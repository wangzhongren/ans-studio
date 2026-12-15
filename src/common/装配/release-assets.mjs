import { readdir, readFile, writeFile, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { directDeliverySources } from './direct-delivery-package.mjs';
import { SOURCE_REF, SOURCE_SHA, exactReleaseVersion } from './release-policy.mjs';
const assets = path.resolve(process.argv[2] ?? 'release-assets');
const provenanceRoot = path.resolve(process.argv[3] ?? 'release-provenance');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const sourceRef = process.env.SOURCE_REF ?? SOURCE_REF;
const expectedVersion = exactReleaseVersion(sourceRef);
const exactRelease = expectedVersion !== undefined;
const commit = value => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);
const expectedSha = exactRelease ? process.env.RELEASE_SOURCE_SHA : SOURCE_SHA;
const git = (...args) => execFileSync('git', args, { maxBuffer: 32 * 1024 * 1024 });
let expectedTree, expectedLock, expectedDirectSources;
if (exactRelease) {
  if (!commit(expectedSha) || expectedSha !== process.env.GITHUB_SHA || git('rev-parse', 'HEAD').toString().trim() !== expectedSha) {
    throw new Error('Expected release SHA, workflow SHA and collection checkout must match');
  }
  expectedTree = git('rev-parse', `${expectedSha}^{tree}`).toString().trim();
  expectedLock = hash(git('show', `${expectedSha}:package-lock.json`));
  expectedDirectSources = Object.fromEntries(directDeliverySources.map(file => [file, hash(git('show', `${expectedSha}:${file}`))]));
}
const names = await readdir(assets);
const manifestNames = names.filter(name => /^manifest-.*\.json$/.test(name));
const targets = new Map([['darwin-arm64', 'mac-arm64'], ['win32-x64', 'win-x64']]);
if (manifestNames.length !== targets.size) throw new Error('Exactly two platform manifests required');
if (names.filter(name => name.endsWith('.zip')).length !== targets.size) throw new Error('Unexpected archive set');
const checksums = names.filter(name => /^SHA256SUMS-.*\.txt$/.test(name) && name !== 'SHA256SUMS-overlay.txt');
if (checksums.length !== targets.size || [...targets.keys()].some(target => !checksums.includes(`SHA256SUMS-${target}.txt`))) {
  throw new Error('Unexpected platform checksum set');
}
const seen = new Set(), expectedZips = new Set();
let canonical;
for (const name of manifestNames) {
  const m = JSON.parse(await readFile(path.join(assets, name), 'utf8'));
  const target = `${m.platform}-${m.arch}`;
  if (!targets.has(target) || seen.has(target) || name !== `manifest-${target}.json`) throw new Error(`Unexpected/duplicate target: ${target}`);
  seen.add(target);
  if (m.sourceRef !== sourceRef || m.sourceSha !== expectedSha || !commit(m.overlaySha) || !commit(m.actualTree)) throw new Error('Invalid release source identity');
  if (process.env.GITHUB_SHA && m.overlaySha !== process.env.GITHUB_SHA) throw new Error('Build overlay differs from release workflow commit');
  if (exactRelease && (m.overlaySha !== expectedSha || m.actualTree !== expectedTree || m.lockSha256 !== expectedLock ||
    m.packageVersion !== expectedVersion || m.smoke?.version !== expectedVersion || m.overlayPatchSha256 !== hash(Buffer.alloc(0)))) {
    throw new Error(`Frozen ${sourceRef} source, version or empty overlay differs: ${target}`);
  }
  if (!m.smoke?.checks || ['entry','rootMounted','driver','csp','cspViolations','dom','preload','ipc','importDisabled','missingConfiguration','settingsEntryDisabled','envPathMatches','console','load'].some(key => m.smoke.checks[key] !== true)) throw new Error(`Incomplete UI checks: ${target}`);
  if (!m.smoke?.ok || !m.smoke.isPackaged || m.smoke.arch !== m.arch || m.smoke.platform !== m.platform || m.process?.code !== 0) throw new Error(`Packaged smoke not verified: ${target}`);
  if (!m.nativeDependencies?.sdkImports?.includes('PACKAGED_SDK_IMPORTS_OK') || !m.nativeDependencies.codexVersion?.includes('0.162.1') || !m.nativeDependencies.claudeVersion) throw new Error(`Native dependencies not verified: ${target}`);
  if (exactRelease) verifyPackagedDelivery(m, target);
  if (canonical && ['sourceRef','sourceSha','overlaySha','actualTree','lockSha256','overlayPatchSha256','builder'].some(key => canonical[key] !== m[key])) throw new Error('Cross-platform build provenance differs');
  canonical ??= m;
  const artifact = m.artifact;
  if (!artifact || path.basename(artifact.file) !== artifact.file || !artifact.file.endsWith('.zip') || !names.includes(artifact.file) || expectedZips.has(artifact.file)) throw new Error('Invalid artifact name');
  if (exactRelease && artifact.file !== `ANS-Studio-${expectedVersion}-${targets.get(target)}.zip`) {
    throw new Error(`ZIP name does not match the exact package version: ${target}`);
  }
  expectedZips.add(artifact.file);
  const artifactPath = path.join(assets, artifact.file);
  const actualHash = createHash('sha256');
  for await (const bytes of createReadStream(artifactPath)) actualHash.update(bytes);
  if ((await stat(artifactPath)).size !== artifact.size || actualHash.digest('hex') !== artifact.sha256) throw new Error(`Artifact hash/size mismatch: ${artifact.file}`);
  const sums = await readFile(path.join(assets, `SHA256SUMS-${target}.txt`), 'utf8');
  if (sums !== `${artifact.sha256}  ${artifact.file}\n`) throw new Error('Checksum file does not bind exact artifact');
}
const dirs = await readdir(provenanceRoot, { withFileTypes: true });
const proofNames = new Set([...targets.values()].map(distribution => `provenance-${distribution}`));
if (dirs.length !== targets.size || dirs.some(dir => !dir.isDirectory() || !proofNames.has(dir.name))) {
  throw new Error('Both platform provenance artifacts required');
}
let patchBytes, provenance;
for (const dir of dirs) {
  const candidate = JSON.parse(await readFile(path.join(provenanceRoot, dir.name, 'release-provenance.json'), 'utf8'));
  const patch = await readFile(path.join(provenanceRoot, dir.name, 'overlay.patch'));
  if (exactRelease && (patch.length !== 0 || !Array.isArray(candidate.overlayPaths) || candidate.overlayPaths.length ||
    !Array.isArray(candidate.excludedChanges) || candidate.excludedChanges.length)) {
    throw new Error('Release provenance must originate from the unmodified frozen source tree');
  }
  if (hash(patch) !== canonical.overlayPatchSha256 || ['sourceRef','sourceSha','overlaySha','actualTree','overlayPatchSha256'].some(key => candidate[key] !== canonical[key])) throw new Error('Overlay patch/provenance not bound to native build manifests');
  if (provenance && JSON.stringify(candidate) !== JSON.stringify(provenance)) throw new Error('Platform provenance artifacts differ');
  provenance = candidate; patchBytes = patch;
}
await writeFile(path.join(assets, 'overlay.patch'), patchBytes);
await writeFile(path.join(assets, 'release-provenance.json'), JSON.stringify(provenance, null, 2) + '\n');
await writeFile(path.join(assets, 'SHA256SUMS-overlay.txt'), `${hash(patchBytes)}  overlay.patch\n${hash(await readFile(path.join(assets, 'release-provenance.json')))}  release-provenance.json\n`);
console.log('RELEASE_ASSET_SET_VERIFIED', ...targets.keys());

function verifyPackagedDelivery(manifest, target) {
  const claude = manifest.nativeDependencies?.claudeNative;
  if (claude?.packageName !== `@anthropic-ai/claude-agent-sdk-${target}` ||
    typeof claude.packageVersion !== 'string' || !claude.packageVersion || claude.cliVersion !== manifest.nativeDependencies.claudeVersion) {
    throw new Error(`Missing packaged Claude native CLI evidence: ${target}`);
  }
  const actual = manifest.directDelivery;
  if (actual?.runtimeAssetsAbsent !== true || actual.workflowSdkAbsent !== true || actual.workflowPresetsAbsent !== true ||
    actual.runtime?.desktopInterfaceLoaded !== true || actual.runtime.sqliteReady !== true ||
    actual.runtime.bundledSyntaxCheck !== true || actual.runtime.preloadDirectOnly !== true || actual.runtime.claudeSdkInitialized !== true) {
    throw new Error(`Missing packaged direct-delivery evidence: ${target}`);
  }
  for (const [file, expected] of Object.entries(expectedDirectSources)) {
    if (actual.sourceSha256?.[file] !== expected) throw new Error(`Direct-delivery source identity differs: ${target}/${file}`);
  }
}
