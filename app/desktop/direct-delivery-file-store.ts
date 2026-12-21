import { mainT } from "./i18n.ts";
import { createHash, randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync, type Stats } from "node:fs";
import { link, lstat, mkdir, open, readdir, realpath, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { sensitiveClass } from "../../src/common/runtime-core/shell-judge/policy.ts";
import type { DirectFileSnapshot } from "../../src/model/direct-delivery.ts";

export type FileEntry = DirectFileSnapshot["files"][number];
export type FileBytes = { bytes: Buffer; info: Stats; hash: string };
export const maxFiles = 6000;
export const maxFileSize = 32 * 1024 * 1024;
export const maxProjectSize = 256 * 1024 * 1024;

export const fileDigest = (value: string | Uint8Array): string => createHash("sha256").update(value).digest("hex");
export const same = (a: string, b: string): boolean => path.relative(a, b) === "";
export const missing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === "ENOENT";
export const exclusiveConflict = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === "EEXIST";
export const isDigest = (value: string): boolean => /^[a-f0-9]{64}$/.test(value);
export const isAddress = (value: string): boolean => /^[\w][\w.:-]{0,255}$/.test(value);
export const stable = (data: unknown): string => JSON.stringify(data, (_key, value: unknown) => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
});
export const includesPath = (root: string, file: string): boolean => {
  const rel = path.relative(root, file);
  return !path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + path.sep);
};

export class FileDeliveryError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export function requireFileCondition(condition: unknown, code: string, message: string): asserts condition {
  if (!condition) throw new FileDeliveryError(code, message);
}

const deniedDirectories = new Set(["角色卡", "role-cards", "node_modules", "vendor", "venv", ".venv", "__pycache__", ".npm", ".pnpm-store"]);

function portableName(segment: string): boolean {
  return segment.length > 0 && segment.trim() === segment && !/[. ]$/.test(segment)
    && !/[\\:*?"<>|\x00-\x1f\x7f]/.test(segment)
    && !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(segment);
}

export function excludedFilePath(relative: string): boolean {
  const parts = relative.replace(/\/$/, "").split("/");
  return sensitiveClass(parts) !== undefined || parts.some(part => deniedDirectories.has(part.toLowerCase()))
    || /^docs\/(?:workflows|proposals|contracts|scheduling|governance|quality|verification|acceptance|evidence)(?:\/|$)/i.test(relative)
    || /^(?:governance-boundary\.yaml|docs\/bootstrap-manifest\.md)$/i.test(relative);
}

export function portableFilePath(relative: string): boolean {
  return relative.length <= 420 && relative.normalize("NFC") === relative
    && relative.replace(/\/$/, "").split("/").every(portableName) && !excludedFilePath(relative);
}

export const coversFile = (file: string, paths: readonly string[]): boolean =>
  paths.some(scope => file === scope || scope.endsWith("/") && file.startsWith(scope));

export function localFilePathAllowed(projectRoot: string, relative: string): boolean {
  if (!portableFilePath(relative)) return false;
  const segments = relative.replace(/\/$/, "").split("/");
  let target = projectRoot;
  try {
    if (!same(realpathSync(projectRoot), projectRoot) || !lstatSync(projectRoot).isDirectory()) return false;
    for (const [index, segment] of segments.entries()) {
      target = path.join(target, segment);
      const info = lstatSync(target);
      const file = index === segments.length - 1 && !relative.endsWith("/");
      if (!same(realpathSync(target), target) || (file ? !info.isFile() || info.nlink !== 1 : !info.isDirectory())) return false;
    }
    return true;
  } catch (error) {
    return target !== projectRoot && missing(error);
  }
}

async function statIfPresent(file: string): Promise<Stats | undefined> {
  return lstat(file).catch(error => { if (!missing(error)) throw error; return undefined; });
}

export async function checkedRoot(root: string): Promise<string> {
  const canonical = await realpath(root);
  requireFileCondition(path.isAbsolute(root) && same(canonical, root) && (await lstat(root)).isDirectory(), "delivery-directory-unsafe", mainT("main.directDelivery.linkedWorkspace"));
  return canonical;
}

export async function checkedDirectory(root: string, segments: readonly string[], create = false): Promise<string | undefined> {
  let dir = await checkedRoot(root);
  for (const segment of segments) {
    requireFileCondition(portableName(segment), "delivery-directory-unsafe", mainT("main.directDelivery.invalidWorkspaceName"));
    dir = path.join(dir, segment);
    if (create) await mkdir(dir, { mode: 0o700 }).catch(error => { if (!exclusiveConflict(error)) throw error; });
    const actual = await statIfPresent(dir);
    if (!actual) return undefined;
    requireFileCondition(actual.isDirectory() && same(await realpath(dir), dir), "delivery-directory-unsafe", mainT("main.directDelivery.linkedWorkspace"));
  }
  return dir;
}

function unchanged(a: Stats, b: Stats): boolean {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}

/** Synchronous, bounded verification for the last authorization check before launch and publication. */
export function deliveredModuleMatches(root: string, file: FileEntry): boolean {
  if (file.size < 0 || file.size > maxFileSize || !localFilePathAllowed(root, file.path)) return false;
  const target = path.join(root, file.path);
  const before = lstatSync(target);
  if (!before.isFile() || before.nlink !== 1 || before.size !== file.size) return false;
  const fd = openSync(target, process.platform === "win32" ? "r" : constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    if (!unchanged(before, fstatSync(fd))) return false;
    const bytes = Buffer.alloc(file.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const n = readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!n) break;
      offset += n;
    }
    return offset === file.size && unchanged(before, fstatSync(fd)) && unchanged(before, lstatSync(target))
      && fileDigest(bytes.subarray(0, offset)) === file.sha256;
  } finally { closeSync(fd); }
}

const privateFileOperations = new Map<string, Promise<unknown>>();

async function withPrivateFileOperation<T>(file: string, operation: () => Promise<T>): Promise<T> {
  const resolved = path.resolve(file);
  const key = process.platform === "win32" ? resolved.toLowerCase() : resolved;
  const previous = privateFileOperations.get(key);
  const result = previous ? previous.then(operation, operation) : Promise.resolve().then(operation);
  privateFileOperations.set(key, result);
  try {
    return await result;
  } finally {
    if (privateFileOperations.get(key) === result) privateFileOperations.delete(key);
  }
}

async function readRegularUnlocked(file: string, allowHardlinks: boolean): Promise<FileBytes | undefined> {
  const original = await statIfPresent(file);
  if (!original) return undefined;
  requireFileCondition(original.isFile() && (allowHardlinks || original.nlink === 1) && original.size <= maxFileSize
    && same(await realpath(file), file), "delivery-file-unsafe", mainT("main.directDelivery.unsafeFile"));
  const fd = await open(file, process.platform === "win32" ? "r" : constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    requireFileCondition(unchanged(original, await fd.stat()), "delivery-file-changed", mainT("main.directDelivery.fileChangedWhileReading"));
    const bytes = Buffer.alloc(original.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const result = await fd.read(bytes, length, bytes.length - length, length);
      if (!result.bytesRead) break;
      length += result.bytesRead;
    }
    requireFileCondition(length === original.size && unchanged(original, await fd.stat()) && unchanged(original, await lstat(file)),
      "delivery-file-changed", mainT("main.directDelivery.fileChangedWhileReading"));
    const bounded = bytes.subarray(0, length);
    return { bytes: bounded, info: original, hash: fileDigest(bounded) };
  } finally {
    await fd.close();
  }
}

export function readRegular(file: string, allowHardlinks = false): Promise<FileBytes | undefined> {
  return allowHardlinks ? withPrivateFileOperation(file, () => readRegularUnlocked(file, true)) : readRegularUnlocked(file, false);
}

/** A private record is published once. A concurrent writer can only reuse identical bytes. */
export function writePrivate(file: string, bytes: Buffer, mode = 0o600, staging = path.dirname(file),
  authorize?: () => Promise<boolean>): Promise<void> {
  // Link creation and cleanup change ctime. Only same-path private operations share this queue.
  return withPrivateFileOperation(file, () => publishPrivate(file, bytes, mode, staging, authorize));
}

async function publishPrivate(file: string, bytes: Buffer, mode: number, staging: string,
  authorize?: () => Promise<boolean>): Promise<void> {
  if (authorize) requireFileCondition(await authorize(), "delivery-write-out-of-scope", mainT("main.directDelivery.writeNotAuthorized"));
  const prefix = ".pending-" + fileDigest(file).slice(0, 24) + "-";
  const actual = await readRegularUnlocked(file, true);
  if (actual) {
    requireFileCondition(actual.bytes.equals(bytes), "delivery-record-drift", mainT("main.directDelivery.recordChanged"));
    if (actual.info.nlink > 1) {
      for (const name of await readdir(staging)) {
        if (!name.startsWith(prefix)) continue;
        const pending = path.join(staging, name);
        const stat = await statIfPresent(pending);
        if (stat?.isFile() && stat.dev === actual.info.dev && stat.ino === actual.info.ino) {
          await unlink(pending).catch(error => { if (!missing(error)) throw error; });
        }
      }
    }
    return;
  }
  const temporary = path.join(staging, prefix + randomUUID());
  await writeFile(temporary, bytes, { flag: "wx", mode, flush: true });
  try {
    if (authorize) requireFileCondition(await authorize(), "delivery-write-out-of-scope", mainT("main.directDelivery.writeNotAuthorized"));
    await link(temporary, file).catch(error => { if (!exclusiveConflict(error)) throw error; });
    requireFileCondition((await readRegularUnlocked(file, true))?.bytes.equals(bytes), "delivery-record-drift", mainT("main.directDelivery.fileContentsMismatch"));
  } finally {
    await unlink(temporary).catch(error => { if (!missing(error)) throw error; });
  }
}

export async function readJson<T>(file: string): Promise<T | undefined> {
  const data = await readRegular(file, true);
  return data ? JSON.parse(data.bytes.toString("utf8")) as T : undefined;
}

export function writeJson(file: string, data: unknown): Promise<void> {
  return writePrivate(file, Buffer.from(stable(data)));
}

export async function checkedFile(root: string, relative: string, createParents = false): Promise<string | undefined> {
  requireFileCondition(portableFilePath(relative) && !relative.endsWith("/"), "delivery-path-restricted", mainT("main.directDelivery.restrictedFilePath", { path: relative }));
  const segments = relative.split("/");
  const basename = segments.pop()!;
  const dir = await checkedDirectory(root, segments, createParents);
  return dir ? path.join(dir, basename) : undefined;
}

export function checkInventory(files: readonly FileEntry[]): void {
  const byPath = new Map<string, string>();
  const directories = new Map<string, string>();
  let total = 0;
  for (const item of files) {
    const key = item.path.toLowerCase();
    const valid = portableFilePath(item.path) && !item.path.endsWith("/") && isDigest(item.sha256) && Number.isSafeInteger(item.size)
      && item.size >= 0 && item.size <= maxFileSize && !byPath.has(key) && !directories.has(key);
    requireFileCondition(valid, "delivery-candidate-path-conflict", mainT("main.directDelivery.invalidFileInventory"));
    byPath.set(key, item.path);
    const parts = item.path.split("/");
    for (let index = 1; index < parts.length; index++) {
      const dir = parts.slice(0, index).join("/");
      const dirKey = dir.toLowerCase();
      const prior = directories.get(dirKey);
      requireFileCondition(!byPath.has(dirKey) && (!prior || prior === dir), "delivery-candidate-path-conflict", mainT("main.directDelivery.directoryConflict"));
      directories.set(dirKey, dir);
    }
    total += item.size;
    requireFileCondition(total <= maxProjectSize && byPath.size <= maxFiles, "delivery-workspace-too-large", mainT("main.directDelivery.projectInventoryLimit"));
  }
}

export async function scanFiles(root: string, capture: (item: FileEntry, bytes: Buffer) => Promise<void>): Promise<FileEntry[]> {
  const real = await checkedRoot(root);
  const pending = [""];
  const files: FileEntry[] = [];
  let scanned = 0;
  let total = 0;
  for (const directory of pending) {
    const abs = await checkedDirectory(real, directory ? directory.split("/") : []);
    requireFileCondition(abs, "delivery-directory-changed", mainT("main.directDelivery.workspaceChangedWhileScanning"));
    for (const name of await readdir(abs)) {
      const relative = directory ? directory + "/" + name : name;
      if (excludedFilePath(relative)) continue;
      requireFileCondition(++scanned <= maxFiles * 2 && portableFilePath(relative), "delivery-workspace-too-large", mainT("main.directDelivery.projectInventoryUnsupported"));
      const entry = path.join(abs, name);
      const info = await lstat(entry);
      if (info.isDirectory()) {
        pending.push(relative);
        continue;
      }
      const payload = await readRegular(entry);
      requireFileCondition(payload, "delivery-file-changed", mainT("main.directDelivery.fileChangedWhileScanning"));
      total += payload.bytes.length;
      requireFileCondition(total <= maxProjectSize && files.length < maxFiles, "delivery-workspace-too-large", mainT("main.directDelivery.projectInventoryLimit"));
      const item = { path: relative, sha256: payload.hash, size: payload.bytes.length };
      await capture(item, payload.bytes);
      files.push(item);
    }
  }
  files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  checkInventory(files);
  return files;
}
