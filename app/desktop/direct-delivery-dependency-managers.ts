import { lstat } from "node:fs/promises";
import path from "node:path";
import { isolatePackageManifest, readPackageManifest, verifyPackageLock } from "../../src/common/runtime-core/governed-package-lock.ts";
import type { DurableResult } from "../../src/model/durable-workflow.ts";
import type { ProjectDependencyRequest } from "../../src/model/runtime.ts";
import { checkedDirectory, checkedFile, checkedRoot, checkInventory, coversFile, fileDigest, localFilePathAllowed,
  missing, portableFilePath, readRegular } from "./direct-delivery-file-store.ts";
import { prepareDirectNpm } from "./governed-package-lock.ts";
import { pipManifest, pipLock, preparePipDependencies } from "./direct-delivery-python.ts";

export interface ProjectDependencyFile {
  path: string;
  bytes: Buffer;
  sha256: string;
  package?: string;
  version?: string;
  source?: string;
}

interface DirectDependencyManagerSpec {
  readonly manager: string;
  readonly manifestPath: string;
  readonly lockPath: string;
  /** Opt in only when the adapter verifies all inputs and isolates its executable. */
  readonly automaticApproval?: { readonly reviewNotes: readonly string[] };
  readonly planningInstructions: readonly string[];
  readonly workerInstructions: readonly string[];
}

type ManagerBinding = Pick<DirectDependencyManagerSpec, "manager" | "manifestPath" | "lockPath" | "automaticApproval">;

export interface PreparedDependencyFiles {
  readonly manifestSha256: string;
  readonly packages: readonly string[];
  readonly cwd: string;
  readonly commands: readonly (readonly string[])[];
  isCurrent(): Promise<boolean>;
  execute(signal?: AbortSignal): Promise<DurableResult<{ lockSha256: string; files: readonly ProjectDependencyFile[] }>>;
  dispose(): Promise<void>;
}

export type PreparedDirectProjectDependencies = ManagerBinding & PreparedDependencyFiles;

type PrepareDependencies = (root: string, request: ProjectDependencyRequest,
  paths: readonly string[], projectRoot: string) => Promise<DurableResult<PreparedDependencyFiles>>;
type DirectDependencyManager = DirectDependencyManagerSpec & { prepare: PrepareDependencies };
type RequestedExport = NonNullable<ProjectDependencyRequest["exports"]>[number];

const npmRegistration: DirectDependencyManager = {
  manager: "npm",
  manifestPath: "package.json",
  lockPath: "package-lock.json",
  automaticApproval: {
    reviewNotes: ["The public npm registry is fixed. Lifecycle scripts and inherited private configuration are disabled."],
  },
  planningInstructions: [
    'When the customer requires an npm dependency, appoint one dependency work item. Its owner and item must both include package.json, package-lock.json and the exact deliverable dependency asset and license paths. Make consumers depend on that work item.',
    'The dependency owner writes the manifest using exact public npm package versions and calls install_project_dependencies. ANS Studio requests command approval, installs in its private directory, and publishes only the verified lockfile and selected assets. Use this dedicated entry point for dependency installation. Workers choose project-specific test or build commands and request their execution through the Shell approval channel.',
    'For an offline browser delivery, select local browser-ready package assets and licenses, serve them through relative scripts, and leave actual browser testing as separate evidence when unavailable.',
  ],
  workerInstructions: [
    'For approved project dependencies, write package.json with exact public versions and call install_project_dependencies({manager:"npm",exports:[{package:"pkg",source:"package-relative/file",target:"approved-local-file"}]}). Only the application can obtain the lockfile and browser assets. Include the approved license export for redistributed assets.',
    'Wait for the actual installation result before using exported files in Node self-tests. If approval or installation fails, report the actual reason and deliver real evidence, without substituting CDN assets or fabricated locks.',
  ],
  prepare: prepareNpmDependencies,
};
const pipRegistration: DirectDependencyManager = {
  manager: "pip",
  manifestPath: pipManifest,
  lockPath: pipLock,
  automaticApproval: {
    reviewNotes: ["Only explicit, exact requirements and pure Python wheels from public PyPI are allowed. No source builds, dependency resolution outside the approved pins, or user configuration are used."],
  },
  planningInstructions: [
    'For third-party Python libraries, authorize one dependency owner for requirements.txt, requirements.lock, and the exact Python package files and licenses it will hand back. Make consumers depend on that work item. Choose pure Python wheels on public PyPI, list exact versions for all needed distributions, and put the selected module files at importable paths in the project root.',
    'The dependency owner writes requirements.txt and calls install_project_dependencies with manager pip. ANS Studio uses a host Python with pip to lock and download the declared wheels in isolation and export approved files. Consumers can import the delivered modules in tests they run through Shell approval.',
  ],
  workerInstructions: [
    'Write one exact project-name==version pin per line in requirements.txt, including any needed transitive distributions. Call install_project_dependencies({manager:"pip",exports:[{package:"six",source:"six.py",target:"six.py"}]}) with the approved exports, including licenses for the redistributed files. source is the exact path inside that distribution’s wheel. Let the app produce requirements.lock.',
    'Use pure Python wheels from public PyPI. Successful exports are ordinary package files; Python self-tests can import a delivered root-level module or package without a new installation. Report actual installation or approval failures instead of substituting files or writing a lock yourself.',
  ],
  prepare: preparePipDependencies,
};
const managers: readonly DirectDependencyManager[] = [npmRegistration, pipRegistration];
const { manifestPath: npmManifest, lockPath: npmLock } = npmRegistration;
const lockLimit = 4 * 1024 * 1024;
const exportLimit = 24;
const exportBytesLimit = 32 * 1024 * 1024;
const dependencyFields = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"] as const;
const semver = "(?:0|[1-9]\\d*)\\.(?:0|[1-9]\\d*)\\.(?:0|[1-9]\\d*)(?:-[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*)?(?:\\+[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*)?";
const exactVersion = new RegExp(`^${semver}$`);

function failure(code: string, message: string): DurableResult<never> {
  return { ok: false, code, message };
}

function reason(error: unknown, fallback: string): string {
  return error instanceof Error && !(error instanceof SyntaxError) && !("code" in error) ? error.message : fallback;
}

function pinnedPackages(manifest: Buffer): ReadonlyMap<string, string> {
  const dependencies = JSON.parse(manifest.toString("utf8")) as Record<string, Record<string, string> | undefined>;
  const pinned = new Map<string, string>();
  for (const field of dependencyFields) {
    for (const [name, version] of Object.entries(dependencies[field] ?? {})) {
      if (!exactVersion.test(version) || (pinned.has(name) && pinned.get(name) !== version)) {
        throw new Error("Each direct npm dependency needs one exact version, such as 3.90.0.");
      }
      pinned.set(name, version);
    }
  }
  if (pinned.size === 0) throw new Error("Declare at least one npm dependency in package.json before asking for installation.");
  return pinned;
}

async function readNpmLock(root: string): Promise<Buffer | undefined> {
  const file = path.join(await checkedRoot(root), npmLock);
  const stat = await lstat(file).catch(error => {
    if (!missing(error)) throw error;
  });
  if (!stat) return;
  if (!stat.isFile() || stat.size > lockLimit) throw new Error("package-lock.json is not a bounded regular file.");
  const payload = await readRegular(file);
  if (!payload) throw new Error("package-lock.json changed while reading.");
  return payload.bytes;
}

type NpmLockEntry = { name?: unknown; version?: unknown; resolved?: unknown };

function validateNpmLock(lock: Buffer, manifest: Buffer, pinned: ReadonlyMap<string, string>): Record<string, NpmLockEntry> {
  verifyPackageLock(lock, manifest);
  const { packages } = JSON.parse(lock.toString("utf8")) as { packages: Record<string, NpmLockEntry> };
  for (const [location, entry] of Object.entries(packages)) {
    if (location === "") continue;
    const name = location.split("/node_modules/").at(-1)!.replace(/^node_modules\//, "");
    const version = entry.version;
    if ((entry.name !== undefined && entry.name !== name) || typeof version !== "string" || !exactVersion.test(version)) {
      throw new Error("The npm lockfile contains an alias or invalid package version.");
    }
    const url = new URL(entry.resolved as string);
    if (url.search || url.hash || decodeURIComponent(url.pathname) !== `/${name}/-/${name.split("/").at(-1)}-${version}.tgz`) {
      throw new Error("An npm package lock entry does not identify the expected public registry archive.");
    }
  }
  for (const [name, expected] of pinned) {
    if (packages[`node_modules/${name}`]?.version !== expected) {
      throw new Error("The npm lockfile does not resolve every direct package to its requested version.");
    }
  }
  return packages;
}

function checkOutputs(root: string, requested: readonly RequestedExport[], paths: readonly string[],
  pinned: ReadonlyMap<string, string>): void {
  if (requested.length > exportLimit) throw new Error("Too many package files were requested.");
  for (const item of requested) {
    if (!pinned.has(item.package) || !portableFilePath(item.source) || item.source.endsWith("/")
      || !portableFilePath(item.target) || item.target.endsWith("/") || item.target.toLowerCase() === npmManifest) {
      throw new Error("Each export must name a declared package and use ordinary relative file paths.");
    }
  }
  const targets = [npmLock, ...requested.map(item => item.target)];
  checkInventory(targets.map(path => ({ path, sha256: "0".repeat(64), size: 0 })));
  if (targets.some(target => !coversFile(target, paths) || !localFilePathAllowed(root, target))) {
    throw new Error("The lockfile and each package export must be inside this work order's approved write paths.");
  }
}

async function readExports(cwd: string, exports: readonly RequestedExport[], locked: Record<string, NpmLockEntry>): Promise<ProjectDependencyFile[]> {
  const versionsChecked = new Set<string>();
  const results: ProjectDependencyFile[] = [];
  let total = 0;
  for (const item of exports) {
    const packageRoot = await checkedDirectory(cwd, ["node_modules", ...item.package.split("/")]);
    if (!packageRoot) throw new Error(`npm did not install the requested package ${item.package} on this platform.`);
    const version = locked[`node_modules/${item.package}`]?.version as string;
    if (!versionsChecked.has(item.package)) {
      const metadata = JSON.parse((await readPackageManifest(packageRoot)).toString("utf8"));
      if (metadata?.name !== item.package || metadata?.version !== version) {
        throw new Error("Installed npm package identity differs from the verified lockfile.");
      }
      versionsChecked.add(item.package);
    }
    const source = await checkedFile(packageRoot, item.source);
    const payload = source ? await readRegular(source) : undefined;
    if (!payload) throw new Error(`The package ${item.package}@${version} does not contain ${item.source}.`);
    total += payload.bytes.length;
    if (total > exportBytesLimit) throw new Error("Requested package exports exceed the 32 MiB handback limit.");
    results.push({ path: item.target, bytes: payload.bytes, sha256: payload.hash, package: item.package, version, source: item.source });
  }
  return results;
}

async function prepareNpmDependencies(root: string, request: ProjectDependencyRequest,
  paths: readonly string[]): Promise<DurableResult<PreparedDependencyFiles>> {
  try {
    await checkedRoot(root);
    const sourceIdentity = await lstat(root, { bigint: true });
    const rawManifest = await readPackageManifest(root);
    const manifest = isolatePackageManifest(rawManifest);
    const pinned = pinnedPackages(manifest);
    const exports = (request.exports ?? []).map(item => Object.freeze({ ...item }));
    checkOutputs(root, exports, paths, pinned);
    const lock = await readNpmLock(root);
    const verifyLock = (bytes: Buffer) => validateNpmLock(bytes, manifest, pinned);
    if (lock) verifyLock(lock);
    const prepared = await prepareDirectNpm(manifest, lock, verifyLock);
    if (!prepared.ok) return prepared;
    const stage = prepared.value;
    const isCurrent = async () => {
      try {
        await checkedRoot(root);
        const info = await lstat(root, { bigint: true });
        if (info.dev !== sourceIdentity.dev || info.ino !== sourceIdentity.ino || !rawManifest.equals(await readPackageManifest(root))) return false;
        const actual = await readNpmLock(root);
        return (!lock ? actual === undefined : actual !== undefined && actual.equals(lock)) && await stage.isCurrent();
      } catch { return false; }
    };
    const stale = () => failure("dependency-inputs-changed", "The work order, manifest, or lockfile changed. Review the current inputs before retrying.");
    return { ok: true, value: Object.freeze({ manifestSha256: fileDigest(rawManifest),
      packages: Object.freeze([...pinned.entries()].map(([name, version]) => `${name}@${version}`).sort()),
      cwd: stage.cwd, commands: stage.commands, isCurrent, dispose: stage.dispose, async execute(signal?: AbortSignal) {
        if (!await isCurrent()) return stale();
        const installed = await stage.execute(signal);
        if (!installed.ok) return installed;
        try {
          const locked = verifyLock(installed.value);
          const files = await readExports(stage.cwd, exports, locked);
          const lockSha256 = fileDigest(installed.value);
          if (!await isCurrent()) return stale();
          if (signal?.aborted) return failure("dependency-npm-cancelled", "The dependency request was cancelled.");
          files.push({ path: npmLock, bytes: installed.value, sha256: lockSha256 });
          return { ok: true as const, value: { lockSha256, files } };
        } catch (error) {
          return failure("dependency-export-invalid", reason(error, "Could not verify the installed package files."));
        }
      },
    }) };
  } catch (error) {
    return failure("dependency-input-invalid", reason(error, "Could not verify the work order's npm dependency files."));
  }
}

function coversManagerFiles(manager: DirectDependencyManagerSpec, paths: readonly string[]): boolean {
  return coversFile(manager.manifestPath, paths) && coversFile(manager.lockPath, paths);
}

export function availableDirectDependencyManagers(paths?: readonly string[]): readonly DirectDependencyManagerSpec[] {
  return paths ? managers.filter(manager => coversManagerFiles(manager, paths)) : managers;
}

export async function prepareDirectProjectDependencies(root: string, request: ProjectDependencyRequest,
  paths: readonly string[], projectRoot = root): Promise<DurableResult<PreparedDirectProjectDependencies>> {
  const registration = managers.find(manager => manager.manager === request.manager);
  if (!registration) return failure("dependency-manager-unsupported",
    `This build supports ${managers.map(manager => manager.manager).join(", ")} project dependencies.`);
  if (!coversManagerFiles(registration, paths)) {
    return failure("dependency-input-invalid", "The manifest and lockfile must be inside this work order's approved write paths.");
  }
  const prepared = await registration.prepare(root, request, paths, projectRoot);
  if (!prepared.ok) return prepared;
  const { manager, manifestPath, lockPath, automaticApproval } = registration;
  return { ok: true, value: Object.freeze({ ...prepared.value, manager, manifestPath, lockPath, automaticApproval }) };
}
