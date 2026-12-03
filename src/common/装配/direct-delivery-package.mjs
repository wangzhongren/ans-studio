import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstat, mkdir, readFile, readdir, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const directDeliverySources = [
  'app/main.ts', 'app/preload.cjs', 'app/desktop/interface.ts', 'app/desktop/direct-delivery.ts',
  'app/desktop/direct-delivery-files.ts', 'app/desktop/direct-delivery-roles.ts',
];

const retiredRuntimeNames = new Set(['daprd', 'daprd.exe', 'scheduler', 'scheduler.exe']);
export const retiredWorkflowSdk = '@dapr/dapr';
const claudeSdkName = 'claude-agent-sdk';
const claudeNativePackage = `${claudeSdkName}-${process.platform}-${process.arch}`;

export async function inspectDirectDeliveryPackage(resources, archiveRoot = resources) {
  const application = path.join(resources, 'app');
  const presetRoot = path.join(application, 'docs', 'workflows');
  const presetsPresent = await lstat(presetRoot).then(() => true, error => {
    if (error.code === 'ENOENT') return false;
    throw error;
  });
  if (presetsPresent) throw new Error('Retired workflow presets are still in the desktop archive');
  const directories = [archiveRoot];
  while (directories.length) {
    const dir = directories.pop();
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const candidate = path.join(dir, entry.name);
      const name = entry.name.toLowerCase();
      if (name === 'dapr-runtime' || !entry.isDirectory() && retiredRuntimeNames.has(name)
        || name === 'dapr' && path.basename(dir).toLowerCase() === '@dapr') {
        throw new Error('Retired workflow runtime in the desktop archive: ' + path.relative(archiveRoot, candidate));
      }
      if (path.basename(dir).toLowerCase() === '@anthropic-ai' &&
        name.startsWith(claudeSdkName + '-') && name !== claudeNativePackage) {
        throw new Error('Claude native package is for a different platform or architecture: ' + path.relative(archiveRoot, candidate));
      }
      if (entry.isDirectory()) directories.push(candidate);
    }
  }
  const sourceSha256 = {};
  for (const relative of directDeliverySources) {
    const bytes = await readFile(path.join(application, relative));
    sourceSha256[relative] = createHash('sha256').update(bytes).digest('hex');
  }
  return { runtimeAssetsAbsent: true, workflowSdkAbsent: true, workflowPresetsAbsent: true, sourceSha256 };
}

export async function probePackagedClaude({ resources, scratch, env }) {
  const packageName = '@anthropic-ai/' + claudeNativePackage;
  if (!(await lstat(resources)).isDirectory()) {
    throw new Error(`Claude native package must resolve inside this archive: ${packageName}`);
  }
  // Normalize the trusted extraction path before checking the exact package locations.
  // In Windows CI the same archive can be spelled through either a short or long TEMP path.
  const scope = path.join(await realpath(resources), 'app', 'node_modules', '@anthropic-ai');
  const sdkPackageFile = path.join(scope, claudeSdkName, 'package.json');
  const expectedNativeManifest = path.join(scope, claudeNativePackage, 'package.json');
  const [actualSdk, actualNative] = await Promise.all([realpath(sdkPackageFile), realpath(expectedNativeManifest)]);
  if (path.relative(sdkPackageFile, actualSdk) !== '' || path.relative(expectedNativeManifest, actualNative) !== '') {
    throw new Error(`Claude native package must resolve inside this archive: ${packageName}`);
  }
  const resolvedManifest = await realpath(createRequire(sdkPackageFile).resolve(packageName + '/package.json'));
  if (path.relative(expectedNativeManifest, resolvedManifest) !== '') {
    throw new Error(`Claude native package must resolve inside this archive: ${packageName}`);
  }
  const [sdk, native] = await Promise.all([sdkPackageFile, expectedNativeManifest].map(async file => JSON.parse(await readFile(file, 'utf8'))));
  if (native.name !== packageName || native.version !== sdk.optionalDependencies?.[packageName] ||
    !native.os?.includes(process.platform) || !native.cpu?.includes(process.arch)) {
    throw new Error(`Claude native package metadata does not match this SDK and platform: ${packageName}`);
  }
  const binary = path.join(path.dirname(expectedNativeManifest), process.platform === 'win32' ? 'claude.exe' : 'claude');
  if (!(await lstat(binary)).isFile() || path.relative(binary, await realpath(binary)) !== '') {
    throw new Error(`Claude native executable must be a regular file inside this archive: ${packageName}`);
  }
  const emptyPath = path.join(scratch, 'claude-empty-path');
  await mkdir(emptyPath);
  const cliVersion = execFileSync(binary, ['--version'], { cwd: scratch, env: { ...env, PATH: emptyPath },
    encoding: 'utf8', timeout: 30_000, windowsHide: true }).trim();
  if (!sdk.claudeCodeVersion || cliVersion.split(/\s+/)[0] !== sdk.claudeCodeVersion) {
    throw new Error(`Claude CLI version does not match the packaged SDK: ${cliVersion}`);
  }
  return { packageName, packageVersion: native.version, cliVersion };
}

export async function probeDirectDeliveryPackage({ resources, executable, scratch, env }) {
  const application = path.join(resources, 'app');
  const inspected = await inspectDirectDeliveryPackage(resources, path.dirname(resources));
  const emptyPath = path.join(scratch, 'empty-path');
  await mkdir(emptyPath);
  const probe = fileURLToPath(new URL('../../../test/装配/fixtures/direct-delivery-package-probe.mjs', import.meta.url));
  const output = execFileSync(executable, [probe, application, scratch], {
    cwd: scratch, env: { ...env, PATH: emptyPath, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', timeout: 45_000, windowsHide: true,
  });
  const runtime = JSON.parse(output.trim());
  if (runtime.desktopInterfaceLoaded !== true || runtime.sqliteReady !== true || runtime.bundledSyntaxCheck !== true ||
    runtime.preloadDirectOnly !== true || runtime.claudeSdkInitialized !== true) {
    throw new Error('Packaged direct delivery probe did not verify the runtime');
  }
  return { ...inspected, runtime };
}
