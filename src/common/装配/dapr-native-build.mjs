import { createHash } from "node:crypto";
import { chmod, copyFile, cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

const goVersion = "1.26.10";
const sourceRevision = "cfb5ee090dda7cfc26145c7703605d831350aa2a";
const componentsVersion = "v1.19.0";
const buildVersion = "1.19.1-ans.sqlite-batch.1";
const buildTags = "stablecomponents,nameresolution_sqlite";
const source = {
  file: `dapr-${sourceRevision}.tar.gz`,
  sha256: "641fd646efde55fcca64b72c3b265acd69dc019ecc1fe276688e22ff848c6676",
  url: `https://codeload.github.com/dapr/dapr/tar.gz/${sourceRevision}`,
};
// Published checksums at https://go.dev/dl/.
const goArchives = {
  "win32-x64": ["windows-amd64.zip", "7ecd2d7260e82c59bcbd7f1077a07cee2dea607295b858df67195a1e4e09629b"],
  "win32-arm64": ["windows-arm64.zip", "6831fd8c31091243d5695c8fa3a721c9f4ae2bb36482763e77e57ee01b76489f"],
  "darwin-x64": ["darwin-amd64.tar.gz", "e820ab780c273ae4a340b79d0f3c4313b74ee029aa3874792145d44b9f4f91da"],
  "darwin-arm64": ["darwin-arm64.tar.gz", "0b5183492292ada170f9b561a834863808dd02edba599e4ad0e89899330020b3"],
  "linux-x64": ["linux-amd64.tar.gz", "ccfe7ae822d2c2f41f4fe7c956199967a4dac22d0ee0d2b2bfdb440aab3b20c5"],
  "linux-arm64": ["linux-arm64.tar.gz", "3f4227ce7b206a513e794f1393adb473a07b46e94d18bd15d1c684bbb7319797"],
};
const upstreamSQLiteSourceHash = "4bd1e907a9f70cfae2b99ff159364569b2fc01b33217a9065beb716c042b1226";
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

export async function buildDaprd({ platform, arch, binary, scratch, cache, fetchAsset, execute }) {
  const host = `${process.platform}-${process.arch}`;
  if (!Object.hasOwn(goArchives, host)) throw new Error(`Pinned Go is not available for ${host}`);
  const [archiveSuffix, archiveSha256] = goArchives[host];
  const goFile = `go${goVersion}.${archiveSuffix}`;
  const goAsset = { file: goFile, sha256: archiveSha256, url: `https://go.dev/dl/${goFile}` };
  const sourceArchive = await fetchAsset(source, cache, scratch);
  const goArchive = await fetchAsset(goAsset, cache, scratch);
  const upstream = join(scratch, "source");
  const toolchain = join(scratch, "toolchain");
  const overlay = join(scratch, "sqlite-overlay");
  await Promise.all([upstream, toolchain, overlay].map((folder) => mkdir(folder, { recursive: true })));
  const sourceDirectory = `dapr-${sourceRevision}`;
  await execute("tar", ["-xf", sourceArchive, "--strip-components", "1", "-C", upstream,
    ...["go.mod", "go.sum", "charts", "cmd/daprd", "pkg", "utils"].map((entry) => `${sourceDirectory}/${entry}`)], { windowsHide: true });
  await execute("tar", ["-xf", goArchive, "-C", toolchain], { windowsHide: true });

  const go = join(toolchain, "go", "bin", process.platform === "win32" ? "go.exe" : "go");
  const buildCache = process.env.ANS_DAPR_BUILD_CACHE ? resolve(process.env.ANS_DAPR_BUILD_CACHE) : cache;
  const goOS = platform === "win" ? "windows" : "darwin";
  const goArch = arch === "x64" ? "amd64" : "arm64";
  const options = { cwd: upstream, windowsHide: true, maxBuffer: 8 * 1024 * 1024, env: {
    ...process.env,
    GOENV: "off", GOFLAGS: "", GOTOOLCHAIN: "local", GOWORK: "off", GOROOT: join(toolchain, "go"),
    GOMODCACHE: join(buildCache, "gomodcache"), GOCACHE: join(buildCache, "gobuildcache"),
    GOOS: goOS, GOARCH: goArch, GOAMD64: "v1", GOARM64: "v8.0", CGO_ENABLED: "0",
  } };
  const { stdout: installed } = await execute(go, ["env", "GOVERSION"], options);
  if (installed.trim() !== `go${goVersion}`) throw new Error("Dapr build toolchain version mismatch");
  const { stdout: download } = await execute(go, ["mod", "download", "-json", `github.com/dapr/components-contrib@${componentsVersion}`], options);
  const module = JSON.parse(download);
  if (module.Version !== componentsVersion || !module.Sum || !module.Dir) throw new Error("Dapr SQLite module provenance is missing");
  const sums = await readFile(join(upstream, "go.sum"), "utf8");
  if (!sums.split(/\r?\n/).includes(`github.com/dapr/components-contrib ${componentsVersion} ${module.Sum}`)) {
    throw new Error("Dapr SQLite module differs from the upstream Go lock");
  }
  const file = "sqlite_dbaccess.go";
  const original = join(module.Dir, "state", "sqlite", file);
  const originalBytes = await readFile(original);
  if (sha256(originalBytes) !== upstreamSQLiteSourceHash) throw new Error("Dapr SQLite source checksum mismatch");
  const patched = join(overlay, file);
  const patch = (await readFile(new URL("./dapr-sqlite-bulkget.patch", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
  const patchFile = join(overlay, "sqlite.patch");
  await writeFile(patched, originalBytes);
  await writeFile(patchFile, patch);
  await execute("git", ["-c", "core.autocrlf=false", "-c", "core.eol=lf", "apply", "--no-index", "--unidiff-zero", patchFile], {
    cwd: overlay, windowsHide: true, env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(overlay) },
  });
  // Go does not permit an overlay inside GOMODCACHE. Use a private module copy
  // and an alternate lockfile so neither downloaded nor upstream files change.
  const components = join(upstream, "components-contrib");
  await cp(module.Dir, components, { recursive: true });
  const replacement = join(components, "state", "sqlite", file);
  await chmod(replacement, 0o644);
  await copyFile(patched, replacement);
  await copyFile(join(upstream, "go.mod"), join(upstream, "ans-go.mod"));
  await writeFile(join(upstream, "ans-go.sum"), sums);
  const modfile = "-modfile=ans-go.mod";
  await execute(go, ["mod", "edit", "-replace=github.com/dapr/components-contrib=./components-contrib", modfile], options);
  const ldflags = ["-s", "-w", `-X github.com/dapr/dapr/pkg/buildinfo.version=${buildVersion}`,
    `-X github.com/dapr/dapr/pkg/buildinfo.gitcommit=${sourceRevision}`, `-X github.com/dapr/kit/logger.DaprVersion=${buildVersion}`].join(" ");
  await execute(go, ["build", "-mod=readonly", modfile, "-buildvcs=false", "-trimpath", "-tags", buildTags,
    "-ldflags", ldflags, "-o", binary, "./cmd/daprd"], options);
  await execute(go, ["mod", "verify"], options);
  return {
    version: buildVersion, source: { ...source, commit: sourceRevision }, go: { ...goAsset, version: goVersion },
    target: `${goOS}/${goArch}`, tags: buildTags, sqliteModule: { version: module.Version, sum: module.Sum },
    sqliteSourceSha256: upstreamSQLiteSourceHash, patchSha256: sha256(patch), patchedSQLiteSourceSha256: sha256(await readFile(patched)),
  };
}
