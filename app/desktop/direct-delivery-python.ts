import { execFile } from "node:child_process";
import { lstat, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { DurableResult } from "../../src/model/durable-workflow.ts";
import type { ProjectDependencyRequest } from "../../src/model/runtime.ts";
import { directTestRuntime } from "../../src/pipeline/orchestration/run-role.ts";
import type { PreparedDependencyFiles, ProjectDependencyFile } from "./direct-delivery-dependency-managers.ts";
import { checkedDirectory, checkedFile, checkedRoot, checkInventory, coversFile, fileDigest, isDigest, localFilePathAllowed, portableFilePath,
  readRegular } from "./direct-delivery-file-store.ts";

export const pipManifest = "requirements.txt";
export const pipLock = "requirements.lock";

const publicIndex = "https://pypi.org/simple/";
const maxPins = 24;
const maxExports = 24;
const maxManifestBytes = 32 * 1024;
const maxWheelBytes = 32 * 1024 * 1024;
const commandTimeoutMs = 120_000;
const namePattern = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/i;
const versionPattern = /^(?:\d+!)?\d+(?:\.\d+)*(?:(?:a|b|rc)\d+)?(?:\.post\d+)?(?:\.dev\d+)?(?:\+[a-z0-9]+(?:\.[a-z0-9]+)*)?$/i;
const wheelNamePattern = /^[a-z0-9_.!+-]+-[a-z0-9_.]+-none-any\.whl$/i;
const privateWrite = { flag: "wx", mode: 0o600 } as const;
const executeFile = promisify(execFile);

const pipLauncher = `import runpy
import site
import sys

# -S skips .pth files and sitecustomize. Only the host interpreter supplies pip.
sys.path.extend(site.getsitepackages())
runpy.run_module("pip", run_name="__main__")
`;

const wheelReader = `import hashlib
import io
import json
import pathlib
import stat
import sys
import zipfile

wheelhouse, plan, output = map(pathlib.Path, sys.argv[1:])
limit = 32 * 1024 * 1024
total = 0
for wheel in json.loads(plan.read_text(encoding="utf-8")):
    with (wheelhouse / wheel["filename"]).open("rb") as source:
        contents = source.read(limit + 1)
    if len(contents) > limit or hashlib.sha256(contents).hexdigest() != wheel["sha256"]:
        raise ValueError("Wheel bytes do not match the verified lock")
    with zipfile.ZipFile(io.BytesIO(contents)) as archive:
        members = archive.infolist()
        if len(members) > 8192:
            raise ValueError("Wheel has too many members")
        metadata = [entry for entry in members if entry.filename.endswith(".dist-info/WHEEL")]
        if len(metadata) != 1 or metadata[0].file_size > 16 * 1024:
            raise ValueError("Invalid wheel metadata")
        lines = archive.read(metadata[0]).decode("utf-8").lower().splitlines()
        if "root-is-purelib: true" not in lines:
            raise ValueError("Only pure Python wheels are supported")
        for request in wheel["exports"]:
            matches = [entry for entry in members if entry.filename == request["source"]]
            if len(matches) != 1:
                raise ValueError("An approved wheel member is missing or ambiguous")
            entry = matches[0]
            mode = stat.S_IFMT(entry.external_attr >> 16)
            if entry.is_dir() or mode not in (0, stat.S_IFREG) or entry.file_size > limit - total:
                raise ValueError("A wheel member is not a bounded regular file")
            data = archive.read(entry)
            if len(data) != entry.file_size:
                raise ValueError("A wheel member length changed")
            total += len(data)
            with (output / str(request["index"])).open("xb") as destination:
                destination.write(data)
`;

type Wheel = { name: string; version: string; url: string; filename: string; sha256: string };
type RequestedExport = NonNullable<ProjectDependencyRequest["exports"]>[number];
type PreparedPip = DurableResult<PreparedDependencyFiles>;

function failure(code: string, message: string): DurableResult<never> {
  return { ok: false, code, message };
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid pip installation report.");
  return value as Record<string, unknown>;
}

function normalizedName(value: string): string {
  if (value.length > 128 || !namePattern.test(value)) throw new Error("A Python distribution name is not valid.");
  return value.toLowerCase().replace(/[-_.]+/g, "-");
}

function parsePins(raw: Buffer, locked: boolean): Map<string, { version: string; sha256?: string }> {
  if (!raw.length || raw.length > maxManifestBytes) throw new Error("Python requirements must be a bounded UTF-8 file.");
  const pins = new Map<string, { version: string; sha256?: string }>();
  for (const line of new TextDecoder("utf-8", { fatal: true }).decode(raw).split(/\r?\n/)) {
    const plain = line.replace(/\s+#.*$/, "").trim();
    if (!plain || plain.startsWith("#")) continue;
    const match = (locked ? /^([^=\s]+)==([^\s]+) --hash=sha256:([a-f0-9]{64})$/ : /^([^=\s]+)\s*==\s*([^\s]+)$/).exec(plain);
    if (!match || match[2]!.length > 64 || !versionPattern.test(match[2]!)) {
      throw new Error(locked
        ? "requirements.lock must contain only exact Python pins and SHA-256 hashes."
        : "requirements.txt needs exact project-name==version pins. Index options, URLs, local projects and requirement includes are unsupported.");
    }
    const name = normalizedName(match[1]!);
    if (pins.has(name) || pins.size >= maxPins) throw new Error("Python requirements contain duplicate or too many distributions.");
    pins.set(name, { version: match[2]!, sha256: match[3] });
  }
  if (!pins.size) throw new Error("Declare at least one Python dependency in requirements.txt.");
  return pins;
}

function readReport(bytes: Buffer, pins: ReturnType<typeof parsePins>): Wheel[] {
  const report = object(JSON.parse(bytes.toString("utf8")));
  if (report.version !== "1" || !Array.isArray(report.install) || report.install.length !== pins.size) {
    throw new Error("pip did not resolve exactly the requested Python dependencies.");
  }
  const wheels = new Map<string, Wheel>();
  for (const entry of report.install) {
    const item = object(entry);
    const metadata = object(item.metadata);
    if (item.requested !== true || item.is_direct !== false || item.is_yanked === true
      || typeof metadata.name !== "string" || typeof metadata.version !== "string") {
      throw new Error("pip reported an unapproved Python distribution.");
    }
    const name = normalizedName(metadata.name);
    const version = metadata.version;
    if (pins.get(name)?.version !== version || wheels.has(name)) throw new Error("pip resolved a different pinned package or version.");
    const download = object(item.download_info);
    if (typeof download.url !== "string") throw new Error("The wheel URL is missing from the pip report.");
    const url = new URL(download.url);
    const filename = url.pathname.split("/").at(-1)!;
    const [wheelName, wheelVersion] = filename.split("-");
    if (url.origin !== "https://files.pythonhosted.org" || url.username || url.password || url.search || url.hash
      || !url.pathname.startsWith("/packages/") || !wheelNamePattern.test(filename) || !wheelName || normalizedName(wheelName) !== name
      || wheelVersion?.toLowerCase() !== version.toLowerCase()) {
      throw new Error("Only version-matched pure Python wheels from the official PyPI file host are supported.");
    }
    const sha256 = object(object(download.archive_info).hashes).sha256;
    if (typeof sha256 !== "string" || !isDigest(sha256)) throw new Error("The wheel has no verified SHA-256 from PyPI.");
    wheels.set(name, { name, version, url: url.href, filename, sha256 });
  }
  return [...wheels.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function approvedExports(root: string, request: ProjectDependencyRequest, paths: readonly string[],
  pins: ReturnType<typeof parsePins>): RequestedExport[] {
  const entries = [...(request.exports ?? [])];
  if (entries.length > maxExports) throw new Error("Too many Python wheel files were requested.");
  for (const entry of entries) {
    if (!pins.has(normalizedName(entry.package))
      || [entry.source, entry.target].some(file => !portableFilePath(file) || file.endsWith("/") || /\.(?:pth|pyc|exe|dll|pyd|so|dylib)$/i.test(file))
      || entry.target.toLowerCase() === pipManifest) {
      throw new Error("Each Python export must be an ordinary file of one pinned pure Python wheel.");
    }
  }
  const targets = [pipLock, ...entries.map(entry => entry.target)];
  checkInventory(targets.map(path => ({ path, sha256: "0".repeat(64), size: 0 })));
  if (targets.some(target => !coversFile(target, paths) || !localFilePathAllowed(root, target))) {
    throw new Error("The Python lockfile and each export must be inside this work order's approved write paths.");
  }
  return entries.map(entry => ({ ...entry, package: normalizedName(entry.package) }));
}

async function runPython(command: readonly string[], cwd: string, operation: string, signal?: AbortSignal): Promise<DurableResult<true>> {
  try {
    await executeFile(command[0]!, [...command.slice(1)], { cwd, shell: false, windowsHide: true,
      env: { HOME: cwd, USERPROFILE: cwd, APPDATA: cwd, LOCALAPPDATA: cwd, XDG_CONFIG_HOME: cwd, XDG_CONFIG_DIRS: cwd,
        TMP: cwd, TEMP: cwd, TMPDIR: cwd, PIP_CONFIG_FILE: devNull,
        ...(process.platform === "win32" ? { SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR } : {}) },
      signal, timeout: commandTimeoutMs, maxBuffer: 128 * 1024 });
    return { ok: true, value: true };
  } catch (error) {
    const facts = error as NodeJS.ErrnoException & { stderr?: string; killed?: boolean };
    const diagnostic = facts.stderr ?? "";
    if (signal?.aborted) return failure("dependency-pip-cancelled", "The Python dependency installation was cancelled.");
    if (facts.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
      return failure("dependency-pip-output-limit", operation + " exceeded the permitted diagnostic output.");
    }
    if (facts.killed) return failure("dependency-pip-timed-out", operation + " timed out.");
    if (facts.code === "ENOENT" || /No module named pip/.test(diagnostic)) {
      return failure("dependency-pip-unavailable", "Install pip for the same trusted host Python interpreter used by self-tests.");
    }
    if (/\b(?:ProxyError|SSLError|(?:Connect|Read)TimeoutError|NewConnectionError|NameResolutionError|RetryError)\b|connection (?:reset|refused)|network is unreachable|could not fetch URL|HTTP error (?:429|5\d\d)/i.test(diagnostic)) {
      return failure("dependency-pip-network", operation + " could not reach public PyPI. Check connectivity and retry the same work order.");
    }
    if (/No matching distribution found|Could not find a version/.test(diagnostic)) {
      return failure("dependency-pip-wheel-unavailable", operation + " found no matching pure Python wheel on public PyPI.");
    }
    return failure("dependency-pip-failed", operation + " failed. Check the exact version, wheel availability, and connection to PyPI.");
  }
}

async function matchesFile(file: string, content: string): Promise<boolean> {
  return (await readRegular(file))?.bytes.equals(Buffer.from(content)) === true;
}

export async function preparePipDependencies(root: string, request: ProjectDependencyRequest,
  paths: readonly string[], projectRoot: string): Promise<PreparedPip> {
  let dispose: (() => Promise<void>) | undefined;
  try {
    await checkedRoot(root);
    const worker = await lstat(root, { bigint: true });
    const roots = [root, await realpath(projectRoot)];
    const manifestPath = path.join(root, pipManifest);
    const lockPath = path.join(root, pipLock);
    const manifest = (await readRegular(manifestPath))?.bytes;
    if (!manifest) throw new Error("Write requirements.txt before requesting Python dependency installation.");
    const pins = parsePins(manifest, false);
    const existingLock = (await readRegular(lockPath))?.bytes;
    const locked = existingLock && parsePins(existingLock, true);
    if (locked && (locked.size !== pins.size || [...pins].some(([name, item]) => locked.get(name)?.version !== item.version))) {
      throw new Error("requirements.lock does not match the pinned requirements.txt.");
    }
    const exports = approvedExports(root, request, paths, pins);
    const runtime = await directTestRuntime("python", roots);
    if (!runtime) return failure("dependency-pip-unavailable", "A trusted host Python with pip is required. Project directories are not searched.");
    const cwd = await mkdtemp(path.join(await realpath(tmpdir()), "ans-pip-"));
    const stage = await lstat(cwd, { bigint: true });
    const stageCurrent = async () => {
      await checkedRoot(cwd);
      const info = await lstat(cwd, { bigint: true });
      return info.dev === stage.dev && info.ino === stage.ino;
    };
    dispose = async () => { if (await stageCurrent()) await rm(cwd, { recursive: true, force: true, maxRetries: 3 }); };
    const pinFile = path.join(cwd, "pins.txt");
    const reportFile = path.join(cwd, "pip-report.json");
    const downloadFile = path.join(cwd, "downloads.txt");
    const launcher = path.join(cwd, "run-pip.py");
    const reader = path.join(cwd, "read-wheels.py");
    const wheelhouse = path.join(cwd, "wheelhouse");
    const exportPlan = path.join(cwd, "exports.json");
    const outDir = path.join(cwd, "outputs");
    const pinContents = [...pins].map(([name, item]) => `${name}==${item.version}\n`).sort().join("");
    const fixedFiles = [[pinFile, pinContents], [launcher, pipLauncher], [reader, wheelReader]] as const;
    await Promise.all(fixedFiles.map(([file, contents]) => writeFile(file, contents, privateWrite)));
    const bootstrap = [runtime.path, "-I", "-B", "-S", launcher, "--isolated", "--disable-pip-version-check",
      "--no-input", "--no-cache-dir", "--keyring-provider", "disabled", "--timeout", "40", "--retries", "1"];
    const resolve = Object.freeze([...bootstrap, "install", "--dry-run", "--ignore-installed", "--no-deps", "--only-binary=:all:",
      "--platform", "any", "--implementation", "py", "--abi", "none", "--index-url", publicIndex, "--report", reportFile, "-r", pinFile]);
    const download = Object.freeze([...bootstrap, "download", "--no-index", "--no-deps", "--only-binary=:all:", "--require-hashes",
      "--dest", wheelhouse, "-r", downloadFile]);
    const extract = Object.freeze([runtime.path, "-I", "-B", "-S", reader, wheelhouse, exportPlan, outDir]);
    const commands = Object.freeze([resolve, download, extract]);
    const isCurrent = async () => {
      try {
        if (!await stageCurrent()) return false;
        await checkedRoot(root);
        const role = await lstat(root, { bigint: true });
        const live = await directTestRuntime("python", [...roots, cwd]);
        const actualLock = (await readRegular(lockPath))?.bytes;
        return role.ino === worker.ino && role.dev === worker.dev && live?.path === runtime.path && live.stamp === runtime.stamp
          && (await readRegular(manifestPath))?.bytes.equals(manifest) === true
          && (existingLock ? actualLock?.equals(existingLock) === true : actualLock === undefined)
          && (await Promise.all(fixedFiles.map(([file, contents]) => matchesFile(file, contents)))).every(Boolean);
      } catch { return false; }
    };
    const stale = () => failure("dependency-pip-inputs-changed", "The Python inputs or interpreter changed, or this approval was already used.");
    let executed = false;
    return { ok: true, value: Object.freeze({ manifestSha256: fileDigest(manifest), packages: Object.freeze(pinContents.trim().split("\n")),
      cwd, commands, isCurrent, dispose, async execute(signal?: AbortSignal) {
        if (executed || !await isCurrent()) return stale();
        executed = true;
        try {
          const resolved = await runPython(resolve, cwd, "PyPI wheel resolution", signal);
          if (!resolved.ok) return resolved;
          const report = (await readRegular(reportFile))?.bytes;
          if (!report || report.length > 4 * 1024 * 1024) throw new Error("pip did not return a bounded wheel report.");
          const wheels = readReport(report, pins);
          if (locked && wheels.some(wheel => locked.get(wheel.name)?.sha256 !== wheel.sha256)) {
            return failure("dependency-pip-lock-mismatch", "The public wheel hashes differ from the existing requirements.lock.");
          }
          if (!await isCurrent()) return stale();
          const downloadContents = wheels.map(wheel => `${wheel.url} --hash=sha256:${wheel.sha256}\n`).join("");
          await writeFile(downloadFile, downloadContents, privateWrite);
          await checkedDirectory(cwd, ["wheelhouse"], true);
          if (!await isCurrent() || await checkedDirectory(cwd, ["wheelhouse"]) !== wheelhouse
            || !await matchesFile(downloadFile, downloadContents)) return stale();
          const downloaded = await runPython(download, cwd, "Hash-checked wheel download", signal);
          if (!downloaded.ok) return downloaded;
          if (await checkedDirectory(cwd, ["wheelhouse"]) !== wheelhouse) return stale();
          const downloadedNames = (await readdir(wheelhouse)).sort();
          if (downloadedNames.length !== wheels.length || wheels.some(wheel => !downloadedNames.includes(wheel.filename))) {
            throw new Error("Downloaded files do not match the verified wheel list.");
          }
          for (const wheel of wheels) {
            const filePath = await checkedFile(wheelhouse, wheel.filename);
            const file = filePath ? await readRegular(filePath) : undefined;
            if (!file || file.bytes.length > maxWheelBytes || file.hash !== wheel.sha256) throw new Error("Downloaded wheel hash does not match PyPI.");
          }
          if (!await isCurrent()) return stale();
          const plan = JSON.stringify(wheels.map(wheel => ({ filename: wheel.filename, sha256: wheel.sha256,
            exports: exports.flatMap((entry, index) => entry.package === wheel.name ? [{ source: entry.source, index }] : []) })));
          await writeFile(exportPlan, plan, privateWrite);
          await checkedDirectory(cwd, ["outputs"], true);
          if (!await isCurrent() || await checkedDirectory(cwd, ["wheelhouse"]) !== wheelhouse
            || await checkedDirectory(cwd, ["outputs"]) !== outDir || !await matchesFile(exportPlan, plan)) return stale();
          const extracted = await runPython(extract, cwd, "Approved wheel file extraction", signal);
          if (!extracted.ok) return extracted;
          if (await checkedDirectory(cwd, ["outputs"]) !== outDir) return stale();
          const files: ProjectDependencyFile[] = [];
          for (const [index, entry] of exports.entries()) {
            const filePath = await checkedFile(outDir, String(index));
            const payload = filePath ? await readRegular(filePath) : undefined;
            if (!payload) throw new Error("An approved Python package file could not be verified after extraction.");
            files.push({ path: entry.target, bytes: payload.bytes, sha256: payload.hash, package: entry.package,
              version: pins.get(entry.package)!.version, source: entry.source });
          }
          if (!await isCurrent()) return stale();
          if (signal?.aborted) return failure("dependency-pip-cancelled", "The Python dependency installation was cancelled.");
          const lock = existingLock ?? Buffer.from(wheels.map(wheel => `${wheel.name}==${wheel.version} --hash=sha256:${wheel.sha256}\n`).join(""));
          const lockSha256 = fileDigest(lock);
          files.push({ path: pipLock, bytes: lock, sha256: lockSha256 });
          return { ok: true as const, value: { lockSha256, files } };
        } catch (error) {
          return failure("dependency-pip-verification-failed", error instanceof Error && !("code" in error)
            ? error.message : "The application could not verify the downloaded Python wheel or its exported files.");
        }
      } }) };
  } catch (error) {
    await dispose?.().catch(() => undefined);
    return failure("dependency-pip-input-invalid", error instanceof Error && !("code" in error)
      ? error.message : "The application could not prepare the approved Python dependency inputs.");
  }
}
