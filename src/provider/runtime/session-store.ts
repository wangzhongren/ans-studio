// Public ANS session index and readable replay. Owner: 运行时核心.
import { constants, realpathSync } from "node:fs";
import { appendFile, link, lstat, mkdir, open, readFile, readdir, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { validateReportSnapshot, canonicalJson } from "../../common/runtime-core/report-provenance.ts";
import { atomicWrite } from "../../common/shared/atomic-write.ts";
import { RUNTIME_KINDS } from "../../common/shared/runtime-shared.ts";
import type { RuntimeKind, RuntimeReplayEntry, RuntimeSessionRecord, RuntimeSessionStorage, RuntimeReportSnapshotV1 } from "../../model/runtime.ts";

export interface RuntimeSessionStoreOptions {
  projectRoot: string;
  roleId: string;
  runtime: RuntimeKind;
  /** Optional host-owned storage root used when constructing the provider. */
  claudeNativeRoot?: string;
}

function validateScope(options: RuntimeSessionStoreOptions): void {
  if (!path.isAbsolute(options.projectRoot)) throw new Error("会话 projectRoot 必须为绝对路径");
  if (!options.roleId || options.roleId === "." || options.roleId === ".." || /[\\/\u0000]/.test(options.roleId)) {
    throw new Error("会话 roleId 必须为单个非空目录名");
  }
  if (!(RUNTIME_KINDS as readonly string[]).includes(options.runtime)) throw new Error(`未知运行时：${options.runtime}`);
}

/** Pure directory calculation; construction and reads never create .ans. */
export function runtimeSessionDirectory(options: RuntimeSessionStoreOptions): string {
  validateScope(options);
  return path.join(options.projectRoot, ".ans", "sessions", options.roleId, options.runtime);
}

function validateRecord(value: unknown, scope: RuntimeSessionStoreOptions): RuntimeSessionRecord {
  if (!value || typeof value !== "object") throw new Error("ANS 会话索引格式无效");
  const record = value as RuntimeSessionRecord;
  if (record.version !== 1 || !record.id || record.roleId !== scope.roleId || record.runtime !== scope.runtime ||
      !["in-memory", "fresh", "resumed", "recovered"].includes(record.contextSource) ||
      typeof record.createdAt !== "string" || typeof record.updatedAt !== "string" ||
      (record.nativeSessionId !== undefined && typeof record.nativeSessionId !== "string") ||
      (record.contextWarning !== undefined && typeof record.contextWarning !== "string")) {
    throw new Error("ANS 会话索引与当前角色/运行时不匹配或格式无效");
  }
  return record;
}

/** Avoid following directory symlinks into another role or runtime during read/write. */
async function checkDirectoryChain(root: string, directory: string): Promise<void> {
  const rel = path.relative(root, directory);
  let current = root;
  for (const segment of ["", ...rel.split(path.sep)]) {
    if (segment) current = path.join(current, segment);
    const stat = await lstat(current).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    if (stat?.isSymbolicLink() || (stat && !stat.isDirectory())) throw new Error(`会话目录不是普通目录：${current}`);
  }
}

async function readOptional(file: string): Promise<string | undefined> {
  const stat = await lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  if (!stat) return undefined;
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`ANS 会话文件不是普通文件：${file}`);
  return readFile(file, "utf8");
}

function physicalProjectPath(root: string): string {
  try { return realpathSync.native(root); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return path.resolve(root);
  }
}

function physicalPathWithMissingSuffix(target: string): string {
  let ancestor = path.resolve(target);
  const missing: string[] = [];
  for (;;) {
    try { return path.join(realpathSync.native(ancestor), ...missing); }
    catch (error) {
      const parent = path.dirname(ancestor);
      if ((error as NodeJS.ErrnoException).code !== "ENOENT" || parent === ancestor) throw error;
      missing.unshift(path.basename(ancestor));
      ancestor = parent;
    }
  }
}

function insideDirectory(directory: string, target: string): boolean {
  const relative = path.relative(directory, target);
  return relative === "" || relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

const nativeSessionIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function isolatedClaudeNativeDirectory(options: RuntimeSessionStoreOptions): string {
  const project = physicalProjectPath(options.projectRoot);
  const hostRoot = options.claudeNativeRoot ?? path.join(physicalProjectPath(homedir()), ".ans-studio", "claude-native");
  if (!path.isAbsolute(hostRoot) || insideDirectory(project, hostRoot)) {
    throw new Error("Claude 原生会话目录必须是项目外的绝对宿主路径。");
  }
  const identity = process.platform === "win32" ? project.toLowerCase() : project;
  return path.join(hostRoot, createHash("sha256").update(JSON.stringify([identity, options.roleId])).digest("hex"));
}

async function readClaudeTranscript(file: string): Promise<Buffer> {
  const source = await lstat(file);
  if (!source.isFile() || source.nlink !== 1) throw new Error("Claude 会话 transcript 不是独立的普通文件。");
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const before = await handle.stat();
    const sameFile = (observed: typeof source) => observed.isFile() && observed.nlink === 1
      && observed.dev === source.dev && observed.ino === source.ino && observed.size === source.size
      && observed.mtimeMs === source.mtimeMs && observed.ctimeMs === source.ctimeMs;
    if (!sameFile(before)) throw new Error("Claude 会话 transcript 在读取前发生变化。");
    const bytes = await handle.readFile();
    if (!sameFile(await handle.stat()) || !sameFile(await lstat(file)) || bytes.length !== before.size) {
      throw new Error("Claude 会话 transcript 在读取期间发生变化。");
    }
    return bytes;
  } finally { await handle.close(); }
}

/** Copy only the active transcript. In particular, legacy settings and SDK caches are not migration inputs. */
async function migrateClaudeTranscript(projectRoot: string, legacyDirectory: string, destination: string, id: string): Promise<void> {
  if (!nativeSessionIdPattern.test(id)) return;
  const name = id + ".jsonl";
  const legacyProjects = path.join(legacyDirectory, "projects");
  await checkDirectoryChain(projectRoot, legacyProjects);
  const entries = await readdir(legacyProjects, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const sources = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const file = path.join(legacyProjects, entry.name, name);
    const stat = await lstat(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    if (stat) sources.push({ file, projectLabel: entry.name });
  }
  if (!sources.length) return;
  if (sources.length !== 1) throw new Error("Claude 会话 transcript 的项目位置无法唯一确认。");
  const { file, projectLabel } = sources[0]!;
  const targetDirectory = path.join(destination, "projects", projectLabel);
  const target = path.join(targetDirectory, name);
  const temporaryPrefix = ".ans-migrate-" + id + "-";
  const targetStat = () => lstat(target).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  const existing = async () => {
    const stat = await targetStat();
    if (!stat) return false;
    if (!stat.isFile()) throw new Error("Claude 项目外 transcript 不是普通文件。");
    if (stat.nlink === 1) return true;
    // A crash between publication and removal of the temporary name must not make the next start fail.
    if (stat.nlink === 2) {
      for (const entry of await readdir(targetDirectory)) {
        if (!entry.startsWith(temporaryPrefix) || !nativeSessionIdPattern.test(entry.slice(temporaryPrefix.length))) continue;
        const pending = path.join(targetDirectory, entry);
        const file = await lstat(pending).catch((error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return undefined;
          throw error;
        });
        if (file?.isFile() && file.dev === stat.dev && file.ino === stat.ino) await unlinkIfPresent(pending);
      }
      const current = await targetStat();
      if (current?.isFile() && current.nlink === 1) return true;
    }
    throw new Error("Claude 项目外 transcript 不是独立的普通文件。");
  };
  await checkDirectoryChain(destination, targetDirectory);
  if (await existing()) return;
  await checkDirectoryChain(projectRoot, path.dirname(file));
  const bytes = await readClaudeTranscript(file);
  await checkDirectoryChain(projectRoot, path.dirname(file));
  await mkdir(targetDirectory, { recursive: true, mode: 0o700 });
  await checkDirectoryChain(destination, targetDirectory);
  const temporary = path.join(targetDirectory, temporaryPrefix + randomUUID());
  const handle = await open(temporary, "wx", 0o600);
  try {
    try { await handle.writeFile(bytes); await handle.sync(); }
    finally { await handle.close(); }
    // Publish only a completely written file and never replace a newer SDK transcript.
    try { await link(temporary, target); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  } finally { await unlinkIfPresent(temporary); }
  if (!await existing()) throw new Error("Claude 会话 transcript 未能迁移到项目外。");
}

async function unlinkIfPresent(file: string): Promise<void> {
  await unlink(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
}

const reportQueues = new Map<string,Promise<unknown>>();
export function createRuntimeSessionStore(options: RuntimeSessionStoreOptions): RuntimeSessionStorage {
  const directory = runtimeSessionDirectory(options);
  const ansDirectory = path.join(directory, "ans");
  const legacyNativeDirectory = path.join(directory, "native");
  const claude = options.runtime === "claude";
  const nativeDirectory = claude ? isolatedClaudeNativeDirectory(options) : legacyNativeDirectory;
  const indexFile = path.join(ansDirectory, "index.json");
  const replayFile = path.join(ansDirectory, "replay.jsonl");
  let queue = Promise.resolve();
  const serialize = <T>(work: () => Promise<T>): Promise<T> => {
    const result = queue.then(work);
    queue = result.then(() => undefined, () => undefined);
    return result;
  };
  const validateNativeDirectory = async () => {
    if (claude) {
      await checkDirectoryChain(options.projectRoot, ansDirectory);
      if (insideDirectory(physicalProjectPath(options.projectRoot), nativeDirectory)) {
        throw new Error("Claude 原生会话目录不能位于项目内。");
      }
    }
    await checkDirectoryChain(claude ? path.parse(nativeDirectory).root : options.projectRoot, nativeDirectory);
  };
  const check = async () => {
    if (!claude) await checkDirectoryChain(options.projectRoot, ansDirectory);
    await validateNativeDirectory();
  };
  const prepare = async () => {
    await check();
    await mkdir(ansDirectory, { recursive: true, mode: 0o700 });
    await check();
  };
  return {
    runtime: options.runtime,
    roleId: options.roleId,
    directory,
    nativeDirectory,
    validateNativeDirectory,
    prepareNativeDirectory: () => serialize(async () => {
      await validateNativeDirectory();
      await mkdir(nativeDirectory, { recursive: true, mode: 0o700 });
      await validateNativeDirectory();
      if (claude) {
        const index = await readOptional(indexFile);
        const id = index === undefined ? undefined : validateRecord(JSON.parse(index), options).nativeSessionId;
        if (id) await migrateClaudeTranscript(options.projectRoot, legacyNativeDirectory, nativeDirectory, id);
      }
    }),
    ...(options.runtime === "pi" ? { legacyDirectory: path.dirname(directory) } : {}),
    saveReport: (value) => {
      const report=validateReportSnapshot(value);
      if(report.source.roleId!==options.roleId||report.source.runtime!==options.runtime) return Promise.reject(new Error("INVALID"));
      const directoryKey=directory+"/reports";
      const work=(reportQueues.get(directoryKey)??Promise.resolve()).then(()=>serialize(async()=>{
        await prepare();
        const reportsDirectory=path.join(ansDirectory,"reports");
        await checkDirectoryChain(options.projectRoot,reportsDirectory);
        await mkdir(reportsDirectory,{recursive:true,mode:0o700});
        await checkDirectoryChain(options.projectRoot,reportsDirectory);
        const file=path.join(reportsDirectory,report.reportId+".json");
        const old=await readOptional(file);
        if(old!==undefined){const prior=validateReportSnapshot(JSON.parse(old));if(canonicalJson(prior)!==canonicalJson(report))throw new Error("CONFLICT");return "already-saved" as const;}
        await atomicWrite(file,JSON.stringify(report)+"\n",{mode:0o600});return "saved" as const;
      }));
      const settled=work.then(()=>undefined,()=>undefined);reportQueues.set(directoryKey,settled);void settled.finally(()=>{if(reportQueues.get(directoryKey)===settled)reportQueues.delete(directoryKey);});return work;
    },
    readReports: () => serialize(async()=>{
      await check();const dir=path.join(ansDirectory,"reports");await checkDirectoryChain(options.projectRoot,dir);
      const files=await readdir(dir).catch((error:NodeJS.ErrnoException)=>{if(error.code==='ENOENT')return [];throw error;});
      const reports:RuntimeReportSnapshotV1[]=[];const reportErrors:{reportId?:string;code:string}[]=[];
      for(const name of files.sort()){
        if(!/^[a-f0-9]{64}\.json$/.test(name)){reportErrors.push({code:'INVALID'});continue;}
        try{const raw=await readOptional(path.join(dir,name));const report=validateReportSnapshot(JSON.parse(raw??''));if(report.reportId!==name.slice(0,-5)||report.source.roleId!==options.roleId||report.source.runtime!==options.runtime)throw Error('INVALID');reports.push(report);}
        catch{reportErrors.push({reportId:name.slice(0,-5),code:'INVALID'});}
      }return {reports,reportErrors};
    }),
    checkpointReplay:()=>serialize(async()=>{await check();const raw=await readOptional(replayFile)??'';return {bytes:Buffer.byteLength(raw),sha256:createHash('sha256').update(raw).digest('hex')};}),
    repairReplayTail:(checkpoint,entries,record)=>serialize(async()=>{
      await prepare();const raw=await readOptional(replayFile)??'';const data=Buffer.from(raw);const prefix=data.subarray(0,checkpoint.bytes);
      if(prefix.length!==checkpoint.bytes||createHash('sha256').update(prefix).digest('hex')!==checkpoint.sha256)throw Error('REPLAY_CHANGED');
      const suffix=data.subarray(checkpoint.bytes).toString('utf8');
      if(suffix&&!suffix.endsWith('\n'))throw Error('REPLAY_DAMAGED');
      const lines=suffix? suffix.slice(0,-1).split('\n'):[];
      for(const line of lines)try{JSON.parse(line);}catch{throw Error('REPLAY_DAMAGED');}
      const intended=entries.map(entry=>JSON.stringify(entry));
      if(lines.length>intended.length||lines.some((line,index)=>line!==intended[index]))throw Error('REPLAY_CHANGED');
      if(record){validateRecord(record,options);await atomicWrite(indexFile,JSON.stringify(record)+'\n',{mode:0o600});}
      await atomicWrite(replayFile,prefix.toString('utf8')+intended.map(line=>line+'\n').join(''),{mode:0o600});
    }),
    readLatest: () => serialize(async () => {
      await check();
      const raw = await readOptional(indexFile);
      return raw === undefined ? undefined : validateRecord(JSON.parse(raw), options);
    }),
    saveSession: (record) => serialize(async () => {
      validateRecord(record, options);
      await prepare();
      await atomicWrite(indexFile, JSON.stringify(record) + "\n", { mode: 0o600 });
    }),
    appendReplay: (entries) => serialize(async () => {
      if (entries.length === 0) return;
      const lines = entries.map((entry) => {
        if (typeof entry.at !== "string" || !["user", "event"].includes(entry.kind) ||
            (entry.kind === "user" && typeof entry.text !== "string") ||
            (entry.kind === "event" && (!entry.event || typeof entry.event.summary !== "string"))) {
          throw new Error("ANS 回放条目格式无效");
        }
        return JSON.stringify(entry);
      }).join("\n") + "\n";
      await prepare();
      // Reject a substituted replay symlink before append; index uses atomic replacement.
      const existing = await lstat(replayFile).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return undefined;
        throw error;
      });
      if (existing && (!existing.isFile() || existing.isSymbolicLink())) throw new Error("ANS 回放文件不是普通文件");
      await appendFile(replayFile, lines, { mode: 0o600 });
    }),
    readReplay: () => serialize(async () => {
      await check();
      const raw = await readOptional(replayFile);
      if (raw === undefined) return [];
      return raw.split("\n").filter((line) => line.trim()).map((line, index) => {
        let entry: RuntimeReplayEntry;
        try { entry = JSON.parse(line) as RuntimeReplayEntry; }
        catch { throw new Error(`ANS 回放第 ${index + 1} 行格式无效`); }
        if (!entry || typeof entry.at !== "string" || !["user", "event"].includes(entry.kind) ||
            (entry.kind === "user" && typeof entry.text !== "string") ||
            (entry.kind === "event" && (!entry.event || typeof entry.event.summary !== "string"))) {
          throw new Error(`ANS 回放第 ${index + 1} 行格式无效`);
        }
        return entry;
      });
    }),
  };
}

export async function readRuntimeSessionHistory(options: RuntimeSessionStoreOptions): Promise<{
  record?: RuntimeSessionRecord; entries: RuntimeReplayEntry[];
}> {
  const store = createRuntimeSessionStore(options);
  const record = await store.readLatest();
  return { ...(record ? { record } : {}), entries: await store.readReplay() };
}

/** Attest the same planned host path as a real session without preparing or exposing it. */
export async function verifyClaudeNativeSessionIsolation(projectRoot: string, roleId: string, skillRoot?: string): Promise<string> {
  const store = createRuntimeSessionStore({ projectRoot, roleId, runtime: "claude" });
  await store.validateNativeDirectory!();
  if (skillRoot) {
    // Strict shell audit resolves its extra root relative to this process and walks its physical tree.
    const skill = physicalPathWithMissingSuffix(skillRoot);
    const native = physicalPathWithMissingSuffix(store.nativeDirectory);
    if (insideDirectory(skill, native) || insideDirectory(native, skill)) {
      throw new Error("Claude 原生会话目录和受审计的技能目录重叠。");
    }
  }
  const canonical = (value: string) => process.platform === "win32" ? value.toLowerCase() : value;
  return createHash("sha256").update(JSON.stringify([
    "claude-native-session-isolation-v1", canonical(physicalProjectPath(projectRoot)), roleId,
    store.runtime, canonical(store.nativeDirectory),
  ])).digest("hex");
}
