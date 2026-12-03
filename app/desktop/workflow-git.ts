// app/desktop/workflow-git.ts
// T3「两条固定工作流路径」B1/B3（2026-11-10，桌面窗口）：git init / `.gitignore` / 合并 main 的
// **端口**。B1 提供骨架（fail-closed 缺省实现）；B3 追加**真实** `ReleaseGitPort`/`BaselineGitPort`
// 实现（固定 argv / sanitized env / 只本地、不 push/tag）。
//
// 依据：实现级方案 v1.3 §5.2（git init -b main / ans-managed `.gitignore` 块 / baseline commit）、
// §4.3（路径 B 既有仓库/任务分支最小准备）、§6.4（合并 main：应用执行、客户本人确认、judge 不可代批）、
// §8.4；B1 验收 AC-14/AC-22、AC-27 Q5；B3 验收 AC-10/AC-11/AC-14/AC-15/AC-16/AC-22、T-07/T-10/T-12。
//
// 纪律：
//  · B1 骨架保持：`createWorkflowGitPort()` 的缺省实现全部 fail-closed 返回
//    `workflow-git-unavailable`，零文件、零进程、零账本副作用（B1 测试逐字保留）。
//  · B3 真实实现在 `createDesktopReleaseGitPort()` / `createDesktopBaselineGitPort()`：
//    固定 argv + sanitized env（清空全部 `GIT_*` 继承值；`GIT_CONFIG_NOSYSTEM=1`、隔离
//    `HOME`/`XDG_CONFIG_HOME` 到项目内 `.ans/git-home`、`GIT_TERMINAL_PROMPT=0`、
//    `GIT_OPTIONAL_LOCKS=0`、`GIT_NO_REPLACE_OBJECTS=1` 等，沿用仓库既有 `git-command.ts` 约定）；
//    不经 shell、无模型自报参数。
//  · 合并 main **只经应用**；冲突只 `merge --abort` 并切回任务分支、不 force/reset/clean、
//    不 push/tag/发布产物；成功后工作区停在 main。项目级临界区锁（进程内）防并发。
//  · `merge-main` **必须客户本人**：`mergeMainConfirmationError` 把 judge/缺省一律判为未授权
//    （G-IR MF-IR-8：不新增 `requestReleaseMerge`；卡由应用构造）。
//  · 失败码与 v1.3 §5.5/§6.4/附录 C/AC-14/AC-22 一致；本层不发明第二套码值。

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs, type Stats } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";

import {
  ensureProjectGitignore,
  taskBranchName,
} from "../../src/common/编排/workflow-service.ts";
import type {
  BaselineGitPort,
  BaselineGitRepositoryState,
  ReleaseGitPort,
  WorkflowGitRepositoryFacts,
  WorkflowServiceFailure,
} from "../../src/common/编排/workflow-service.ts";
import type { GitOid } from "../../src/model/trunk.ts";
import type { DurableA11GitObservation, DurableEffectOutcome, DurableProblem, DurableReleaseRequest, DurableReleaseSnapshot, DurableResult } from "../../src/model/durable-workflow.ts";
import type { ReleaseFileChange, ReleaseMergeKind } from "../../src/model/runtime.ts";
// B4.2（2026-11-10）：固定 staged 检查 argv 的唯一合法来源（门禁引擎经 Service 出口再导出；
// 消费者不得另抄一份）。桌面端口只读消费，不复制规则/门禁实现。
import { TASK_GIT_STAGED_INSPECTION_ARGV } from "../../src/service/gate/shell-rules.ts";
import type { ShellTaskGitBudgets, ShellTaskGitCommandFacts } from "../../src/common/编排/shell-gate.ts";
import type { TaskGitShellPort } from "../../src/pipeline/orchestration/run-role.ts";

/** 端口失败码（v1.3 §5.5/§6.4/附录 C；AC-14/AC-16/AC-22）。 */
export type WorkflowGitFailureCode =
  | "b-repository-required"
  | "baseline-git-init-failed"
  | "baseline-parent-repository-detected"
  | "baseline-repository-dirty"
  | "baseline-gitignore-dirty"
  | "baseline-branch-exists"
  | "release-workflow-not-ready"
  | "release-unauthorized"
  | "release-main-busy"
  | "release-merge-conflict"
  | "release-already-merged"
  | "release-rejected"
  | "git-command-not-ordinary"
  /** B1 端口骨架缺省实现（B3 注入真实实现前一律 fail-closed）。 */
  | "workflow-git-unavailable";

export interface WorkflowGitFailure {
  readonly ok: false;
  readonly code: WorkflowGitFailureCode;
  readonly message: string;
  readonly missing?: readonly string[];
}

function fail(code: WorkflowGitFailureCode, message: string, missing?: readonly string[]): WorkflowGitFailure {
  return { ok: false, code, message, ...(missing !== undefined ? { missing } : {}) };
}

/** `git init -b main` 或缺省 tag 的幂等结果：既有仓库（含 worktree `.git` 文件）按 existing 原样保留。 */
export type WorkflowGitRepositoryState = "initialized" | "existing";

export interface EnsureRepositoryRequest {
  readonly projectRoot: string;
}
export type EnsureRepositoryResult =
  | { readonly ok: true; readonly state: WorkflowGitRepositoryState; readonly branch: string }
  | WorkflowGitFailure;

/** ans-managed `.gitignore` 托管块（条目单一来源 = 编排 `workflow-service.ts::ANS_GITIGNORE_ENTRIES`）。 */
export interface EnsureGitignoreRequest {
  readonly projectRoot: string;
}
export type EnsureGitignoreResult =
  | { readonly ok: true; readonly changed: boolean; readonly sha256: string }
  | WorkflowGitFailure;

/** 任务分支 `ans/task/<workflowId>`：同一 workflow 可复用自有分支；同名他属分支 ⇒ `baseline-branch-exists`。 */
export interface PrepareTaskBranchRequest {
  readonly projectRoot: string;
  readonly workflowId: string;
  /** 路径 B 从当前 HEAD 创建（不强制 main）；缺省 = 当前 HEAD。 */
  readonly base?: "head" | "main";
}
export type PrepareTaskBranchResult =
  | { readonly ok: true; readonly branch: string; readonly baseOid: string; readonly reused: boolean }
  | WorkflowGitFailure;

/**
 * 合并 main 的客户确认**唯一有效来源**（AC-14/T-15）：`by` 只允许 `customer`。
 * judge/模型/指令来源一律未授权（judge 只能转人工/拒绝，不得 approve、不得冒充客户）。
 */
export interface MergeMainConfirmation {
  readonly by: "customer" | "judge";
  readonly decisionId?: string;
  readonly at?: string;
}

/**
 * 纯校验：合并执行前必须持客户本人确认。缺省/`judge`/非 customer ⇒ `release-unauthorized`
 * （fail-closed；不产生第二来源、不默认通过）。B3 在呈卡与执行前调用。
 */
export function mergeMainConfirmationError(
  confirmation: MergeMainConfirmation | undefined,
): WorkflowGitFailure | undefined {
  if (confirmation === undefined || confirmation.by !== "customer") {
    return fail(
      "release-unauthorized",
      "合并 main 未被授权：必须由客户本人在 merge-main 高风险确认卡上确认；judge 只能转人工/拒绝，不得代批。",
      ["customer-confirmation"],
    );
  }
  return undefined;
}

/** `merge-main` preview 必含字段（AC-14；应用构造，模型不可自报；B3 呈现）。 */
export interface MergeMainPreview {
  readonly workflowId: string;
  readonly flowId: string;
  /** main 当前 OID；main unborn ⇒ null（`mergeKind:"initial"`）。 */
  readonly mainBaseOid: string | null;
  readonly branchTipOid: string;
  readonly fileCount: number;
  readonly diffStat: string;
  readonly mergeKind: "merge" | "initial";
  readonly highRiskNotes: readonly string[];
}

export interface MergeMainRequest {
  readonly projectRoot: string;
  readonly workflowId: string;
  readonly flowId: string;
  readonly branch: string;
  readonly tipOid: string;
  readonly preview: MergeMainPreview;
  /** 客户本人确认（缺失/judge ⇒ `release-unauthorized`，不进入执行）。 */
  readonly confirmation?: MergeMainConfirmation;
}

export interface MergeMainFileChange {
  readonly path: string;
  readonly status: string;
}

/** `release.merged` 回执（AC-22；幂等 `release:<workflowId>:<tipOid>`；不 push/tag）。 */
export interface MergeMainResult {
  readonly ok: true;
  readonly mergeKind: "merge" | "initial";
  readonly baseOid: string | null;
  readonly tipOid: string;
  readonly mergeOid: string;
  readonly files: readonly MergeMainFileChange[];
  readonly diffDigest: string;
}

/**
 * 工作流 Git 端口（B3 注入真实实现）。B1 缺省实现 = 全 fail-closed 桩：
 * 可类型化、可被测试断言「未执行任何 git 副作用」。
 */
export interface WorkflowGitPort {
  ensureRepository(request: EnsureRepositoryRequest): Promise<EnsureRepositoryResult>;
  ensureGitignore(request: EnsureGitignoreRequest): Promise<EnsureGitignoreResult>;
  prepareTaskBranch(request: PrepareTaskBranchRequest): Promise<PrepareTaskBranchResult>;
  mergeMain(request: MergeMainRequest): Promise<MergeMainResult | WorkflowGitFailure>;
}

const unavailable = (operation: string): WorkflowGitFailure =>
  fail(
    "workflow-git-unavailable",
    `${operation} 未执行：B1 仅提供端口骨架，Git 业务由 B3 实现（fail-closed，零副作用）。`,
  );

/**
 * 构造工作流 Git 端口：B1 无实现 ⇒ 全 fail-closed；B3 以 `implementation` 注入真实业务。
 * 即使注入部分实现，未提供的操作仍 fail-closed（绝不回落 shell/默认 git）。
 */
export function createWorkflowGitPort(implementation?: Partial<WorkflowGitPort>): WorkflowGitPort {
  return {
    ensureRepository: implementation?.ensureRepository ?? (async () => unavailable("git init")),
    ensureGitignore: implementation?.ensureGitignore ?? (async () => unavailable(".gitignore")),
    prepareTaskBranch: implementation?.prepareTaskBranch ?? (async () => unavailable("任务分支准备")),
    mergeMain: implementation?.mergeMain ?? (async (request) => {
      // B1 骨架也必须先执行客户本人确认的纯校验（防止未来实现遗漏；judge/缺省 ⇒ 未授权）。
      return mergeMainConfirmationError(request.confirmation) ?? unavailable("合并 main");
    }),
  };
}

// ══════════════════════════════════════════════════════════════════════════════════════════════
// T3 B3（2026-11-10，桌面窗口）：**真实** Git 端口实现（`ReleaseGitPort` / `BaselineGitPort`）
//
// 依据：v1.3 §5.2（git init -b main / ans-managed `.gitignore` / baseline commit / 任务分支 / dirty）、
// §4.3（路径 B：既有仓库、从当前 HEAD 建/复用任务分支）、§6.4（合并 main：initial/`merge --no-ff`/
// 冲突 abort 回任务分支/不 push/tag）、§8.4；B3 验收 AC-10/AC-11/AC-14/AC-15/AC-16/AC-22、T-07/T-10/T-12。
//
// 固定执行约定（与仓库既有 `src/provider/trunk/impl/git-command.ts` 同向）：
//  · 不经 shell（`spawn(...,{shell:false})`）、argv 固定、无模型自报；
//  · sanitized env：继承值中的全部 `GIT_*` 一律丢弃；`GIT_CONFIG_NOSYSTEM=1`、`GIT_CONFIG_GLOBAL`
//    指向项目内空文件、`HOME`/`XDG_CONFIG_HOME` 隔离到 `<projectRoot>/.ans/git-home`、
//    `GIT_TERMINAL_PROMPT=0`、`GIT_OPTIONAL_LOCKS=0`、`GIT_NO_REPLACE_OBJECTS=1`、`GIT_ATTR_NOSYSTEM=1`、
//    `GIT_CEILING_DIRECTORIES=<projectRoot>`（禁止上溯父仓库）、`LC_ALL=C`；
//  · 仓库本地身份缺省（`user.name/user.email`）只写 `.git/config`（不改用户全局配置）。
// ══════════════════════════════════════════════════════════════════════════════════════════════

const GIT_TIMEOUT_MS = 30_000;
const GIT_OUTPUT_LIMIT = 4 * 1024 * 1024;
/** Git 空树 OID（sha1/sha256）：unborn main 的 preview/merge 基线。 */
const EMPTY_TREE_OID: Readonly<Record<"sha1" | "sha256", string>> = Object.freeze({
  sha1: "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
  sha256: "6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321",
});

interface GitRunSuccess {
  readonly ok: true;
  readonly stdout: string;
  readonly stderr: string;
}
interface GitRunFailure {
  readonly ok: false;
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly error?: string;
}
type GitRunResult = GitRunSuccess | GitRunFailure;

function portFailure(code: string, message: string, missing?: readonly string[]): WorkflowServiceFailure {
  return { ok: false, code, message, ...(missing !== undefined ? { missing: [...missing] } : {}) };
}

function hashSha256(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function asMessage(result: GitRunFailure): string {
  const detail = `${result.stderr || result.stdout}`.trim();
  return result.error !== undefined ? `${result.error}${detail !== "" ? `：${detail}` : ""}` : detail;
}

/**
 * sanitized 环境（每次调用现场构造；不在进程内缓存）。`HOME`/`XDG_CONFIG_HOME` 隔离到项目内
 * `.ans/git-home`，`GIT_CONFIG_GLOBAL` 指向该目录下的空文件——不读用户全局 config/hooks。
 */
async function sanitizedGitEnv(projectRoot: string): Promise<NodeJS.ProcessEnv> {
  const home = path.join(projectRoot, ".ans", "git-home");
  const emptyConfig = path.join(home, "gitconfig-empty");
  const hooksDir = path.join(home, "hooks-empty");
  await fs.mkdir(hooksDir, { recursive: true }).catch(() => undefined);
  try {
    const info = await fs.stat(emptyConfig);
    if (!info.isFile()) await fs.writeFile(emptyConfig, "", "utf8");
  } catch {
    await fs.writeFile(emptyConfig, "", "utf8").catch(() => undefined);
  }
  const env: NodeJS.ProcessEnv = {};
  for (const key of [
    "SystemRoot", "WINDIR", "TEMP", "TMP", "PATH", "PATHEXT", "ComSpec",
    "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "OS", "USERPROFILE", "PROGRAMDATA", "SYSTEMDRIVE",
  ]) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  Object.assign(env, {
    HOME: home,
    XDG_CONFIG_HOME: home,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: emptyConfig,
    GIT_TERMINAL_PROMPT: "0",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_NO_REPLACE_OBJECTS: "1",
    GIT_ATTR_NOSYSTEM: "1",
    GIT_LFS_SKIP_SMUDGE: "1",
    GIT_CEILING_DIRECTORIES: projectRoot,
    LC_ALL: "C",
    LANG: "C",
    TZ: "UTC",
    GIT_AUTHOR_NAME: "ANS Application",
    GIT_AUTHOR_EMAIL: "ans@local",
    GIT_COMMITTER_NAME: "ANS Application",
    GIT_COMMITTER_EMAIL: "ans@local",
  });
  return env;
}

/** 固定 argv 的 git 执行（无 shell；输出/时限有界；永不抛错，失败如实返回）。 */
async function runGit(
  projectRoot: string,
  argv: readonly string[],
  options: { input?: string; timeoutMs?: number; outputLimit?: number; indexFile?: string; environmentRoot?: string; commitDate?: string } = {},
): Promise<GitRunResult> {
  const environmentRoot = options.environmentRoot ?? projectRoot;
  const env = await sanitizedGitEnv(environmentRoot);
  env.GIT_CEILING_DIRECTORIES = projectRoot;
  if (options.indexFile !== undefined) env.GIT_INDEX_FILE = options.indexFile;
  if (options.commitDate !== undefined) env.GIT_AUTHOR_DATE = env.GIT_COMMITTER_DATE = options.commitDate;
  const hooksDir = path.join(environmentRoot, ".ans", "git-home", "hooks-empty");
  // B4.2：调用方可给更小的输出预算；硬上限仍是本模块的 `GIT_OUTPUT_LIMIT`（绝不放大）。
  const outputLimit = Math.max(1, Math.min(Math.floor(options.outputLimit ?? GIT_OUTPUT_LIMIT), GIT_OUTPUT_LIMIT));
  // `-c core.hooksPath` 把用户/仓库 hooks 关在门外（不做副作用）；其余参数由调用方固定给出。
  const args = ["-c", `core.hooksPath=${hooksDir}`, "-c", "core.longpaths=true", ...argv];
  return await new Promise<GitRunResult>((resolve) => {
    let stdout = "";
    let stderr = "";
    let done = false;
    let timedOut = false;
    let killedForLimit = false;
    let spawnError: string | undefined;
    const finish = (exitCode: number | null): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (timedOut) {
        resolve({ ok: false, exitCode, stdout, stderr, error: `git 命令超时（${options.timeoutMs ?? GIT_TIMEOUT_MS}ms）` });
      } else if (killedForLimit) {
        resolve({ ok: false, exitCode, stdout, stderr, error: "git 输出超出上限" });
      } else if (spawnError !== undefined) {
        resolve({ ok: false, exitCode, stdout, stderr, error: `git 无法启动：${spawnError}` });
      } else if (exitCode === 0) {
        resolve({ ok: true, stdout, stderr });
      } else {
        resolve({ ok: false, exitCode, stdout, stderr });
      }
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn("git", args, { cwd: projectRoot, env, shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    } catch (error) {
      resolve({ ok: false, exitCode: null, stdout: "", stderr: "", error: `git 无法启动：${error instanceof Error ? error.message : String(error)}` });
      return;
    }
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, options.timeoutMs ?? GIT_TIMEOUT_MS);
    const append = (current: string, chunk: string): string => {
      if (killedForLimit) return current;
      const next = current + chunk;
      if (next.length > outputLimit) {
        killedForLimit = true;
        child.kill();
        return next.slice(0, outputLimit);
      }
      return next;
    };
    child.stdout?.setEncoding("utf8").on("data", (chunk: string) => { stdout = append(stdout, chunk); });
    child.stderr?.setEncoding("utf8").on("data", (chunk: string) => { stderr = append(stderr, chunk); });
    child.once("error", (error: Error) => { spawnError = error.message; finish(null); });
    child.once("close", (code: number | null) => finish(code));
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(options.input ?? "");
  });
}

/** 仓库本地身份缺省（只写 `.git/config`）：返回是否应用过缺省。 */
async function ensureIdentityDefaults(projectRoot: string): Promise<boolean> {
  let applied = false;
  const defaults: ReadonlyArray<readonly [string, string]> = [["user.name", "ANS"], ["user.email", "ans@local"]];
  for (const [key, value] of defaults) {
    const current = await runGit(projectRoot, ["config", "--local", "--get", key]);
    if (!current.ok || current.stdout.trim() === "") {
      const written = await runGit(projectRoot, ["config", "--local", key, value]);
      if (written.ok) applied = true;
    }
  }
  return applied;
}

async function objectFormatOf(projectRoot: string): Promise<"sha1" | "sha256"> {
  const result = await runGit(projectRoot, ["rev-parse", "--show-object-format"]);
  const value = result.ok ? result.stdout.trim() : "";
  return value === "sha256" ? "sha256" : "sha1";
}

async function revParseOid(projectRoot: string, rev: string): Promise<GitOid | undefined> {
  const result = await runGit(projectRoot, ["rev-parse", "--verify", "--quiet", `${rev}^{commit}`]);
  const hex = result.ok ? result.stdout.trim() : "";
  if (hex === "") return undefined;
  return { objectFormat: await objectFormatOf(projectRoot), hex };
}

async function currentBranchOf(projectRoot: string): Promise<string> {
  const symbolic = await runGit(projectRoot, ["symbolic-ref", "--short", "-q", "HEAD"]);
  const symbolicName = symbolic.ok ? symbolic.stdout.trim() : "";
  if (symbolicName !== "") return symbolicName;
  const abbreviated = await runGit(projectRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const name = abbreviated.ok ? abbreviated.stdout.trim() : "";
  return name !== "" && name !== "HEAD" ? name : "(detached)";
}

interface PorcelainEntry {
  readonly status: string;
  readonly path: string;
  readonly origPath?: string;
}

/** `git status --porcelain=v1 -z` 解析（rename/copy 的第二路径字段一并消费）。 */
function parsePorcelainZ(raw: string): PorcelainEntry[] {
  const tokens = raw.split("\0");
  const entries: PorcelainEntry[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    if (token === "") continue;
    const status = token.slice(0, 2);
    const entryPath = token.slice(3);
    if (status.startsWith("R") || status.startsWith("C")) {
      const origPath = tokens[index + 1] ?? "";
      index += 1;
      entries.push({ status, path: entryPath, origPath });
    } else {
      entries.push({ status, path: entryPath });
    }
  }
  return entries;
}

async function statusEntriesOf(projectRoot: string, definitionFile?: string, executionContract = false): Promise<PorcelainEntry[] | undefined> {
  let selectedDefinition: string | undefined;
  if (definitionFile && /^docs\/workflows\/[\w][\w.-]*\.ya?ml$/i.test(definitionFile)) {
    const abs = path.join(projectRoot, definitionFile);
    const definition = await fs.lstat(abs).catch(() => undefined);
    const actualPath = definition?.isFile() && await fs.realpath(abs).catch(() => undefined);
    const expectedPath = path.join(await fs.realpath(projectRoot), definitionFile);
    if (actualPath && path.relative(expectedPath, actualPath) === "") selectedDefinition = definitionFile;
  }
  const args = ["status", "--porcelain=v1", "-z", selectedDefinition ? "--untracked-files=all" : "--untracked-files=normal"];
  const result = executionContract ? await executionGit(projectRoot, projectRoot, args) : await runGit(projectRoot, args);
  if (!result.ok) return undefined;
  return parsePorcelainZ(result.stdout).filter(entry => entry.status !== "??" || entry.path !== selectedDefinition);
}

async function readGitignoreSha256(projectRoot: string): Promise<string | null> {
  try {
    const bytes = await fs.readFile(path.join(projectRoot, ".gitignore"));
    return hashSha256(bytes);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function isGitignoreTracked(projectRoot: string): Promise<boolean> {
  const result = await runGit(projectRoot, ["ls-files", "--error-unmatch", "--", ".gitignore"]);
  return result.ok && result.stdout.trim() !== "";
}

async function gitignoreWorktreeDirty(projectRoot: string): Promise<boolean> {
  const result = await runGit(projectRoot, ["status", "--porcelain=v1", "-z", "--", ".gitignore"]);
  return result.ok && result.stdout !== "";
}

/** 只读仓库事实（发布前置与端口的共同来源）。 */
async function inspectRepositoryFacts(projectRoot: string, definitionFile?: string): Promise<
  { ok: true; facts: WorkflowGitRepositoryFacts } | WorkflowServiceFailure
> {
  const headOid = await revParseOid(projectRoot, "HEAD");
  if (headOid === undefined) {
    return portFailure("release-workflow-not-ready", "当前工作区没有提交（HEAD 不可解析），无法发布。", ["head-oid"]);
  }
  const entries = await statusEntriesOf(projectRoot, definitionFile);
  if (entries === undefined) {
    return portFailure("release-workflow-not-ready", "git status 读取失败（fail-closed）。");
  }
  const trackedChanges = entries.filter((entry) => !entry.status.startsWith("??") && !entry.status.startsWith("!!")).length;
  const untracked = entries.filter((entry) => entry.status.startsWith("??")).map((entry) => entry.path);
  const mainOid = await revParseOid(projectRoot, "refs/heads/main");
  const gitignoreSha256 = await readGitignoreSha256(projectRoot);
  const gitignoreTrackedDirty = (await isGitignoreTracked(projectRoot)) && (await gitignoreWorktreeDirty(projectRoot));
  return {
    ok: true,
    facts: {
      branch: await currentBranchOf(projectRoot),
      headOid,
      mainOid: mainOid ?? null,
      objectFormat: headOid.objectFormat,
      trackedChanges,
      untracked,
      gitignoreSha256,
      gitignoreTrackedDirty,
    },
  };
}

interface NameStatusEntry {
  readonly status: string;
  readonly path: string;
}

/** `git diff --name-status -z` 解析（rename/copy 取新路径）。 */
function parseNameStatusZ(raw: string): NameStatusEntry[] {
  const tokens = raw.split("\0");
  const entries: NameStatusEntry[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const status = tokens[index]!;
    if (status === "") continue;
    const first = tokens[index + 1] ?? "";
    if (status.startsWith("R") || status.startsWith("C")) {
      const newPath = tokens[index + 2] ?? "";
      index += 2;
      entries.push({ status: status.charAt(0), path: newPath });
    } else {
      index += 1;
      entries.push({ status: status.charAt(0), path: first });
    }
  }
  return entries;
}

/** main OID（unborn ⇒ 空树）↔ tip 的 files/diff stat/diffDigest（diffDigest = sha256(name-status + stat)）。 */
async function previewMergeReal(
  projectRoot: string,
  mainOid: GitOid | null,
  tipOid: GitOid,
): Promise<
  | { ok: true; files: ReleaseFileChange[]; fileCount: number; diffStat: string; diffDigest: string }
  | WorkflowServiceFailure
> {
  const base = mainOid !== null ? mainOid.hex : EMPTY_TREE_OID[tipOid.objectFormat];
  const nameStatus = await runGit(projectRoot, ["diff", "--name-status", "-z", base, tipOid.hex]);
  if (!nameStatus.ok) {
    return portFailure("release-merge-failed", `读取分支↔main 变更失败：${asMessage(nameStatus)}`);
  }
  const files: ReleaseFileChange[] = parseNameStatusZ(nameStatus.stdout)
    .filter((entry) => entry.path !== "")
    .map((entry) => ({ path: entry.path, status: entry.status }));
  const stat = await runGit(projectRoot, ["diff", "--stat", "--no-color", base, tipOid.hex]);
  if (!stat.ok) {
    return portFailure("release-merge-failed", `读取 diff stat 失败：${asMessage(stat)}`);
  }
  const diffStat = stat.stdout.trim();
  const diffDigest = hashSha256(`${nameStatus.stdout}\n${diffStat}`);
  return { ok: true, files, fileCount: files.length, diffStat, diffDigest };
}

// —— 项目级 Git 临界区（进程内；B3 桌面 = 单一主进程） ——
const projectGitSections = new Map<string, string>();

/**
 * 获取项目级 Git 临界区（发布合并与后续 shell commit 门禁共用同一把锁）。
 * 已占用 ⇒ 返回 `undefined`（调用方 fail-closed，不排队）；返回的函数幂等释放。
 */
export function acquireProjectGitCriticalSection(projectRoot: string, owner: string): (() => void) | undefined {
  const key = path.resolve(projectRoot);
  if (projectGitSections.has(key)) return undefined;
  projectGitSections.set(key, owner);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (projectGitSections.get(key) === owner) projectGitSections.delete(key);
  };
}

/** 测试/诊断用只读视图：该项目的临界区当前持有者。 */
export function projectGitCriticalSectionOwner(projectRoot: string): string | undefined {
  return projectGitSections.get(path.resolve(projectRoot));
}

/** 真实发布合并（`ReleaseGitPort.mergeMain`）：固定 argv；只本地；冲突 abort + 切回任务分支。 */
async function mergeMainReal(request: {
  projectRoot: string;
  workflowId: string;
  flowId: string;
  branch: string;
  baseOid: GitOid | null;
  tipOid: GitOid;
  mergeKind: ReleaseMergeKind;
  durable?: {
    snapshot: DurableReleaseSnapshot;
    marker: string;
    definitionFile?: string;
    claim(): Promise<{ ok: true } | ({ ok: false } & DurableProblem)>;
  };
}): Promise<
  | {
      ok: true;
      mergeKind: ReleaseMergeKind;
      baseOid: GitOid | null;
      tipOid: GitOid;
      mergeOid: GitOid;
      files: ReleaseFileChange[];
      diffDigest: string;
    }
  | WorkflowServiceFailure
> {
  const release = acquireProjectGitCriticalSection(request.projectRoot, `release-main:${request.workflowId}`);
  if (release === undefined) {
    return portFailure("release-main-busy", "项目级 Git 临界区被占用（并发合并/提交）；未合并。");
  }
  try {
    const factsResult = await inspectRepositoryFacts(request.projectRoot, request.durable?.definitionFile);
    if (!factsResult.ok) return factsResult;
    const facts = factsResult.facts;
    if (facts.branch !== request.branch) {
      return portFailure("release-branch-mismatch", `当前分支 ${facts.branch} != 任务分支 ${request.branch}；未合并。`);
    }
    if (facts.headOid.hex !== request.tipOid.hex) {
      return portFailure("release-merge-failed", `任务分支 tip 已漂移（${facts.headOid.hex} != ${request.tipOid.hex}）；未合并。`);
    }
    if (facts.trackedChanges > 0 || facts.untracked.length > 0) {
      return portFailure("release-workflow-not-ready", "工作区不 clean；未合并（不 stash/reset/clean）。");
    }
    if (request.mergeKind === "initial") {
      if (facts.mainOid !== null) {
        return portFailure("release-merge-failed", "main 已存在（initial 合并前提不再成立）；未合并。");
      }
    } else if (request.baseOid === null || facts.mainOid === null || facts.mainOid.hex !== request.baseOid.hex) {
      return portFailure("release-merge-failed", "main base OID 已漂移；未合并。");
    }
    const durableBaseline = request.durable?.snapshot.baselineOid;
    const preview = await previewMergeReal(request.projectRoot, durableBaseline
      ? { objectFormat: request.tipOid.objectFormat, hex: durableBaseline } : request.baseOid, request.tipOid);
    if (!preview.ok) return preview;
    if (request.durable) {
      if (preview.diffDigest !== request.durable.snapshot.diffDigest
        || JSON.stringify(preview.files.map(file => file.path)) !== JSON.stringify(request.durable.snapshot.files)) {
        return portFailure("release-workflow-not-ready", "The approved diff has changed.");
      }
      const claimed = await request.durable.claim();
      if (!claimed.ok) return portFailure("release-workflow-not-ready", claimed.message);
    }
    if (request.mergeKind === "initial") {
      // main unborn ⇒ `git switch -c main <tipOid>`（mergeKind:"initial"；工作区停在 main）。
      const created = await runGit(request.projectRoot, ["switch", "-c", "main", request.tipOid.hex]);
      if (!created.ok) {
        // 并发创建 main：若 main 已存在且恰为 tip ⇒ 视为 initial 成功；其余 fail-closed。
        const mainNow = await revParseOid(request.projectRoot, "refs/heads/main");
        if (mainNow === undefined || mainNow.hex !== request.tipOid.hex) {
          return portFailure("release-merge-failed", `创建 main 失败：${asMessage(created)}`);
        }
        const switched = await runGit(request.projectRoot, ["switch", "main"]);
        if (!switched.ok) {
          return portFailure("release-main-busy", `main 已存在但切换失败：${asMessage(switched)}`);
        }
      }
      return {
        ok: true,
        mergeKind: "initial",
        baseOid: null,
        tipOid: request.tipOid,
        mergeOid: request.tipOid,
        files: preview.files,
        diffDigest: preview.diffDigest,
      };
    }
    // main 已存在 ⇒ 先切 main（被其他 worktree 占用/切换失败 ⇒ release-main-busy），再 `merge --no-ff`。
    const switched = await runGit(request.projectRoot, ["switch", "main"]);
    if (!switched.ok) {
      return portFailure("release-main-busy", `切换到 main 失败（可能被其他 worktree 占用）：${asMessage(switched)}`);
    }
    if (request.durable) {
      const beforeMerge = await revParseOid(request.projectRoot, "HEAD");
      if (beforeMerge?.hex !== request.durable.snapshot.mainOid) {
        return portFailure("release-workflow-not-ready", "Main changed before the actual merge command.");
      }
    }
    const merged = await runGit(request.projectRoot, [
      "merge",
      "--no-ff",
      "-m",
      request.durable?.marker ?? `ANS release merge ${request.branch} (${request.workflowId})`,
      request.durable ? request.tipOid.hex : request.branch,
    ]);
    if (!merged.ok) {
      const conflict = /CONFLICT|Automatic merge failed/i.test(`${merged.stdout}\n${merged.stderr}`);
      // 冲突/失败：只 `merge --abort`（不 force/reset/clean）并切回任务分支。
      if (conflict) await runGit(request.projectRoot, ["merge", "--abort"]);
      const back = await runGit(request.projectRoot, ["switch", request.branch]);
      if (conflict) {
        return portFailure(
          "release-merge-conflict",
          `合并 main 冲突：已 merge --abort 并${back.ok ? "切回" : "尝试切回（失败）"}任务分支 ${request.branch}；不 force/reset。`,
        );
      }
      return portFailure(
        "release-merge-failed",
        `合并 main 失败：${asMessage(merged)}${back.ok ? "" : `（切回任务分支失败：${asMessage(back)}）`}`,
      );
    }
    const mergeOid = await revParseOid(request.projectRoot, "HEAD");
    if (mergeOid === undefined) {
      return portFailure("release-merge-failed", "合并成功但无法解析合并提交 OID（fail-closed）。");
    }
    return {
      ok: true,
      mergeKind: "merge",
      baseOid: request.baseOid,
      tipOid: request.tipOid,
      mergeOid,
      files: preview.files,
      diffDigest: preview.diffDigest,
    };
  } finally {
    release();
  }
}

/** 上溯查找父仓库（任何祖先目录含 `.git`；不自动嵌套初始化）。 */
async function findParentRepository(projectRoot: string): Promise<string | undefined> {
  let parent = path.dirname(path.resolve(projectRoot));
  for (let depth = 0; depth < 64; depth += 1) {
    try {
      const info = await fs.stat(path.join(parent, ".git"));
      if (info !== undefined) return parent;
    } catch {
      /* 无 .git ⇒ 继续上溯 */
    }
    const next = path.dirname(parent);
    if (next === parent) return undefined;
    parent = next;
  }
  return undefined;
}

async function ensureRepositoryReal(request: {
  projectRoot: string;
  allowInit: boolean;
}, durableMarker?: string, expectOwnedRepository = false): Promise<{ ok: true; repository: BaselineGitRepositoryState } | WorkflowServiceFailure> {
  const root = request.projectRoot;
  let gitEntry: Awaited<ReturnType<typeof fs.lstat>> | undefined;
  try {
    gitEntry = await fs.lstat(path.join(root, ".git"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      return portFailure("baseline-git-init-failed", `读取 .git 失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (gitEntry === undefined) {
    if (!request.allowInit) {
      return portFailure("b-repository-required", "路径 B 需要既有 Git 仓库（不自动 git init）；请人工初始化或改走路径 A。");
    }
    const parent = await findParentRepository(root);
    if (parent !== undefined) {
      return portFailure("baseline-parent-repository-detected", `项目根位于其他仓库工作树内（${parent}）；不自动嵌套初始化。`);
    }
    const initialized = durableMarker ? await initializeDurableRepository(root, durableMarker) : await runGit(root, ["init", "-b", "main"]);
    if (durableMarker && !initialized.ok) return portFailure("baseline-git-init-failed", asMessage(initialized));
    if (!initialized.ok) {
      // 旧 git 不支持 `-b`：`git init` + `git symbolic-ref HEAD refs/heads/main`（G-9：初始分支钉死 main）。
      const plain = await runGit(root, ["init"]);
      if (!plain.ok) {
        return portFailure("baseline-git-init-failed", `git init 失败：${asMessage(initialized)}`);
      }
      const symref = await runGit(root, ["symbolic-ref", "HEAD", "refs/heads/main"]);
      if (!symref.ok) {
        return portFailure("baseline-git-init-failed", `设置初始分支 main 失败：${asMessage(symref)}`);
      }
    }
    const identityDefaultsApplied = await ensureIdentityDefaults(root);
    const objectFormat = await objectFormatOf(root);
    const mainOid = await revParseOid(root, "refs/heads/main");
    return {
      ok: true,
      repository: {
        state: "initialized",
        branch: await currentBranchOf(root),
        baseOid: null,
        mainUnborn: mainOid === undefined,
        initialBranch: "main",
        objectFormat,
        ...(identityDefaultsApplied ? { identityDefaultsApplied: true } : {}),
      },
    };
  }
  // 既有仓库（目录或 worktree `.git` 文件）：原样保留，只补仓库本地身份缺省。
  if (durableMarker && expectOwnedRepository && !await hasDurableInitializationMarker(root, durableMarker)) {
    return portFailure("workflow-baseline-reconciliation-required", "The newly present repository has no marker for this baseline operation.");
  }
  const identityDefaultsApplied = await ensureIdentityDefaults(root);
  const mainOid = await revParseOid(root, "refs/heads/main");
  const branch = await currentBranchOf(root);
  return {
    ok: true,
    repository: {
      state: "existing",
      branch,
      baseOid: mainOid ?? null,
      mainUnborn: mainOid === undefined,
      initialBranch: branch,
      objectFormat: await objectFormatOf(root),
      ...(identityDefaultsApplied ? { identityDefaultsApplied: true } : {}),
    },
  };
}

/**
 * `.gitignore` ans-managed 块 + 仅 `.gitignore` 的 baseline commit。
 * 被跟踪且有未提交修改 ⇒ `baseline-gitignore-dirty`（不覆盖用户改动）；提交只含 `.gitignore`。
 */
async function ensureGitignoreReal(request: { projectRoot: string }, durableMarker?: string): Promise<
  { ok: true; changed: boolean; committed: boolean; sha256: string } | WorkflowServiceFailure
> {
  const root = request.projectRoot;
  const trackedBefore = await isGitignoreTracked(root);
  if (trackedBefore && (await gitignoreWorktreeDirty(root))) {
    return portFailure("baseline-gitignore-dirty", "`.gitignore` 已被跟踪且有未提交修改（不覆盖用户改动）；交运营/人处理。");
  }
  const ensured = await ensureProjectGitignore(root);
  if (!ensured.ok) return portFailure(ensured.code, ensured.message);
  await ensureIdentityDefaults(root);
  let committed = false;
  if (ensured.changed || !trackedBefore) {
    const added = await runGit(root, ["add", "--", ".gitignore"]);
    if (!added.ok) {
      return portFailure("baseline-gitignore-write-failed", `git add .gitignore 失败：${asMessage(added)}`);
    }
    const commit = await runGit(root, ["commit", "-m", "ANS baseline: ans-managed .gitignore",
      ...(durableMarker ? ["-m", `ANS durable baseline ${durableMarker}`] : []), "--", ".gitignore"]);
    if (!commit.ok) {
      const stillDirty = await gitignoreWorktreeDirty(root);
      if (stillDirty) {
        return portFailure("baseline-gitignore-write-failed", `baseline commit 失败：${asMessage(commit)}`);
      }
      committed = false;
    } else {
      committed = true;
    }
  }
  return { ok: true, changed: ensured.changed, committed, sha256: ensured.sha256 };
}

async function inspectWorktreeReal(request: { projectRoot: string; branch?: string }, definitionFile?: string): Promise<
  { ok: true; branch: string; trackedChanges: number; untracked: string[] } | WorkflowServiceFailure
> {
  const entries = await statusEntriesOf(request.projectRoot, definitionFile);
  if (entries === undefined) {
    return portFailure("baseline-git-init-failed", "git status 读取失败（fail-closed）。");
  }
  const trackedChanges = entries.filter((entry) => !entry.status.startsWith("??") && !entry.status.startsWith("!!")).length;
  const untracked = entries.filter((entry) => entry.status.startsWith("??")).map((entry) => entry.path);
  return { ok: true, branch: await currentBranchOf(request.projectRoot), trackedChanges, untracked };
}

/** 复用分支时尽力给出基点（main 与分支的 merge-base；无 main/无法解析 ⇒ null）。 */
async function approximateBaseOid(projectRoot: string, branch: string): Promise<GitOid | null> {
  const mainOid = await revParseOid(projectRoot, "refs/heads/main");
  if (mainOid === undefined) return null;
  const mergeBase = await runGit(projectRoot, ["merge-base", "refs/heads/main", `refs/heads/${branch}`]);
  const hex = mergeBase.ok ? mergeBase.stdout.trim() : "";
  return hex === "" ? null : { objectFormat: mainOid.objectFormat, hex };
}

async function prepareTaskBranchReal(request: {
  projectRoot: string;
  workflowId: string;
  base: "head" | "main";
  allowReuse: boolean;
}): Promise<
  { ok: true; branch: string; baseOid: GitOid | null; reused: boolean } | WorkflowServiceFailure
> {
  const root = request.projectRoot;
  const branch = taskBranchName(request.workflowId);
  const branchRef = `refs/heads/${branch}`;
  const exists = (await runGit(root, ["show-ref", "--verify", "--quiet", branchRef])).ok;
  if (exists) {
    if (!request.allowReuse) {
      return portFailure(
        "baseline-branch-exists",
        `任务分支 ${branch} 已存在且不属于当前 workflow（不删除/不强推）；请新 workflowId 或人工核对。`,
      );
    }
    const switched = await runGit(root, ["switch", branch]);
    if (!switched.ok) {
      const message = asMessage(switched);
      if (/local changes|would be overwritten/i.test(message)) {
        return portFailure("baseline-repository-dirty", `切换到任务分支失败（工作区有本地改动）：${message}`);
      }
      return portFailure("baseline-branch-exists", `复用任务分支失败：${message}`);
    }
    return { ok: true, branch, baseOid: await approximateBaseOid(root, branch), reused: true };
  }
  const baseRef = request.base === "main" ? "refs/heads/main" : "HEAD";
  const baseOid = await revParseOid(root, baseRef);
  const created = baseOid !== undefined
    ? await runGit(root, ["switch", "-c", branch, baseRef])
    : await runGit(root, ["switch", "-c", branch]);
  if (!created.ok) {
    const message = asMessage(created);
    if (/already exists/i.test(message)) {
      return portFailure("baseline-branch-exists", `任务分支 ${branch} 已存在：${message}`);
    }
    if (/local changes|would be overwritten/i.test(message)) {
      return portFailure("baseline-repository-dirty", `创建工作区任务分支失败（工作区有本地改动）：${message}`);
    }
    return portFailure("baseline-git-init-failed", `创建任务分支 ${branch} 失败：${message}`);
  }
  return { ok: true, branch, baseOid: baseOid ?? null, reused: false };
}

/**
 * 构造**真实** `ReleaseGitPort`（桌面 B3 注入 `prepareReleaseMerge`/`executeReleaseMerge`）：
 * 只本地操作（inspect/preview/mergeMain），**无 push/tag**。确认语义（客户本人）由调用方纯校验。
 */
export function createDesktopReleaseGitPort(): ReleaseGitPort {
  return {
    inspectRepository: async ({ projectRoot }) => inspectRepositoryFacts(projectRoot),
    previewMerge: async ({ projectRoot, mainOid, tipOid }) => previewMergeReal(projectRoot, mainOid, tipOid),
    mergeMain: async (request) => mergeMainReal(request),
  };
}

export async function previewDurableMerge(input: {
  projectRoot: string;
  branch: string;
  baselineOid: string;
  definitionFile?: string;
}): Promise<DurableResult<{
  mainOid: string;
  tipOid: string;
  files: string[];
  diffDigest: string;
  diffStat: string;
}>> {
  const facts = await inspectRepositoryFacts(input.projectRoot, input.definitionFile);
  if (!facts.ok) return facts;
  const { branch, headOid, mainOid, trackedChanges, untracked } = facts.facts;
  if (mainOid === null || branch !== input.branch || trackedChanges || untracked.length) {
    return portFailure("release-workflow-not-ready", "The task branch and main must have known commits and the worktree must be clean.");
  }
  const [baseline, alreadyMerged] = await Promise.all([
    runGit(input.projectRoot, ["merge-base", "--is-ancestor", input.baselineOid, headOid.hex]),
    runGit(input.projectRoot, ["merge-base", "--is-ancestor", headOid.hex, mainOid.hex]),
  ]);
  if (!baseline.ok || alreadyMerged.ok || alreadyMerged.exitCode !== 1 || headOid.hex === input.baselineOid) {
    return portFailure("release-workflow-not-ready", "The task tip does not prove a new change from its authorized baseline.");
  }
  const preview = await previewMergeReal(input.projectRoot, { objectFormat: headOid.objectFormat, hex: input.baselineOid }, headOid);
  if (!preview.ok) return preview;
  return {
    ok: true,
    value: {
      mainOid: mainOid.hex,
      tipOid: headOid.hex,
      files: preview.files.map(file => file.path),
      diffDigest: preview.diffDigest,
      diffStat: preview.diffStat,
    },
  };
}

function durableMergeMarker(workflowId: string, requestId: string): string {
  return `ANS durable release ${workflowId} ${requestId}`;
}

export async function mergeDurableMain(input: {
  projectRoot: string;
  workflowId: string;
  flowId: string;
  release: DurableReleaseRequest;
  definitionFile?: string;
  claim: NonNullable<Parameters<typeof mergeMainReal>[0]["durable"]>["claim"];
}): ReturnType<typeof mergeMainReal> {
  const { requestId, digest, generation, snapshot, decision } = input.release;
  const provenance = decision?.provenance;
  const trusted = decision?.source === "customer" && (!provenance || provenance.source === "customer")
    || decision?.source === "delegated-chief" && provenance?.source === "delegated-chief"
      && provenance.requestId === requestId && provenance.digest === digest && provenance.generation === generation
      && Number.isSafeInteger(provenance.delegationRevision) && provenance.delegationRevision >= 0
      && typeof provenance.reason === "string" && provenance.reason.trim().length > 0;
  if (!trusted || decision?.action !== "approve" || typeof decision.id !== "string" || !decision.id.trim()) {
    return portFailure("release-workflow-not-ready", "The current release requires a matching recorded approval.");
  }
  const objectFormat = await objectFormatOf(input.projectRoot);
  return mergeMainReal({
    projectRoot: input.projectRoot,
    workflowId: input.workflowId,
    flowId: input.flowId,
    branch: snapshot.branch,
    baseOid: { objectFormat, hex: snapshot.mainOid },
    tipOid: { objectFormat, hex: snapshot.tipOid },
    mergeKind: "merge",
    durable: {
      snapshot,
      marker: durableMergeMarker(input.workflowId, requestId),
      definitionFile: input.definitionFile,
      claim: input.claim,
    },
  });
}

export async function verifyDurableMerge(input: {
  projectRoot: string;
  workflowId: string;
  requestId: string;
  snapshot: DurableReleaseSnapshot;
  writePaths: readonly string[];
  definitionFile?: string;
}): Promise<DurableResult<{ mainOid: string; files: string[]; diffDigest: string }>> {
  const { projectRoot, workflowId, requestId, snapshot } = input;
  const facts = await inspectRepositoryFacts(projectRoot, input.definitionFile);
  if (!facts.ok) return facts;
  const { branch, headOid, mainOid, trackedChanges, untracked } = facts.facts;
  if (branch !== "main" || mainOid?.hex !== headOid.hex || trackedChanges || untracked.length) {
    return portFailure("release-workflow-not-ready", "The current worktree cannot establish the durable merge result.");
  }
  const [commit, taskTip] = await Promise.all([
    runGit(projectRoot, ["show", "-s", "--format=%P%n%s", headOid.hex]),
    revParseOid(projectRoot, `refs/heads/${snapshot.branch}`),
  ]);
  if (!commit.ok || taskTip?.hex !== snapshot.tipOid
    || commit.stdout.trim().replace(/\r\n/g, "\n") !== `${snapshot.mainOid} ${snapshot.tipOid}\n${durableMergeMarker(workflowId, requestId)}`) {
    return portFailure("release-workflow-not-ready", "Main does not prove this exact approved merge.");
  }
  const diff = await previewMergeReal(projectRoot, { objectFormat: headOid.objectFormat, hex: snapshot.mainOid }, headOid);
  if (!diff.ok) return diff;
  const files = diff.files.map(file => file.path);
  const allowed = new Set(input.writePaths);
  if (files.length === 0 || files.some(file => !allowed.has(file))) {
    return portFailure("release-workflow-not-ready", "The actual merge has no authorized diff.");
  }
  return { ok: true, value: { mainOid: headOid.hex, files, diffDigest: diff.diffDigest } };
}

/**
 * 构造**真实** `BaselineGitPort`（桌面 B3 注入 `completeTeamPlanFixed`/`preparePathBStart`）：
 * A9 `git init -b main`（allowInit=true）；路径 B 无仓库 ⇒ `b-repository-required`（不自动 init）。
 */
export function createDesktopBaselineGitPort(definitionFile?: string): BaselineGitPort {
  return {
    ensureRepository: async (request) => ensureRepositoryReal(request),
    ensureGitignore: async (request) => ensureGitignoreReal(request),
    inspectWorktree: async (request) => inspectWorktreeReal(request, definitionFile),
    prepareTaskBranch: async (request) => prepareTaskBranchReal(request),
  };
}

const durableBaselineMarkerFile = "ans-baseline-operation";

async function initializeDurableRepository(projectRoot: string, marker: string) {
  const template = await fs.mkdtemp(path.join(tmpdir(), "ans-baseline-template-"));
  try {
    await fs.writeFile(path.join(template, durableBaselineMarkerFile), marker, { flag: "wx", mode: 0o600 });
    return await runGit(projectRoot, ["init", "-b", "main", `--template=${template}`]);
  } finally {
    await fs.unlink(path.join(template, durableBaselineMarkerFile)).catch(() => undefined);
    await fs.rmdir(template).catch(() => undefined);
  }
}

export interface DurableBaselineOrigin {
  repositoryBefore: "absent" | "existing";
  mainBefore: string;
}

export async function durableBaselineOrigin(projectRoot: string, workflowId: string): Promise<DurableResult<DurableBaselineOrigin>> {
  const git = await fs.lstat(path.join(projectRoot, ".git")).catch(error => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  });
  if (!git) return { ok: true, value: { repositoryBefore: "absent", mainBefore: "" } };
  const main = await revParseOid(projectRoot, "refs/heads/main");
  const oldTaskBranch = await revParseOid(projectRoot, `refs/heads/${taskBranchName(workflowId)}`);
  if ((!git.isDirectory() && !git.isFile()) || await currentBranchOf(projectRoot) !== "main" || oldTaskBranch) {
    return portFailure("workflow-baseline-reconciliation-required", "The existing workspace must be on main with no branch for the pending operation.");
  }
  return { ok: true, value: { repositoryBefore: "existing", mainBefore: main?.hex ?? "" } };
}

async function proveDurableBaselineState(
  projectRoot: string, workflowId: string, marker: string, origin: DurableBaselineOrigin,
): Promise<DurableResult<{ reuseBranch?: GitOid; mainOid?: GitOid; onTaskBranch?: boolean }>> {
  const git = await fs.lstat(path.join(projectRoot, ".git")).catch(error => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  });
  const fail = () => portFailure("workflow-baseline-reconciliation-required", "Git does not prove the original baseline operation. Keep the current worktree and inspect it.");
  if (!git) return origin.repositoryBefore === "absent" ? { ok: true, value: {} } : fail();
  if (!git.isDirectory() && !git.isFile()) return fail();
  if (origin.repositoryBefore === "absent") {
    if (!git.isDirectory() || !await hasDurableInitializationMarker(projectRoot, marker)) return fail();
  }
  const mainOid = await revParseOid(projectRoot, "refs/heads/main");
  const branch = taskBranchName(workflowId);
  const prepared = await revParseOid(projectRoot, `refs/heads/${branch}`);
  const current = await currentBranchOf(projectRoot);
  if ((current !== "main" && current !== branch) || prepared && prepared.hex !== mainOid?.hex) return fail();
  if (prepared) {
    const reflog = await runGit(projectRoot, ["reflog", "-1", "--format=%gs", `refs/heads/${branch}`]);
    if (!reflog.ok || reflog.stdout.trim() !== `ANS durable baseline ${marker}`) return fail();
  }
  if ((mainOid?.hex ?? "") !== origin.mainBefore) {
    if (!mainOid) return fail();
    const commit = await runGit(projectRoot, ["show", "-s", "--format=%P%n%B", mainOid.hex]);
    const content = commit.stdout.trimEnd().replace(/\r\n/g, "\n").split("\n");
    const changed = await runGit(projectRoot, ["diff-tree", "--root", "--no-commit-id", "--name-only", "-r", mainOid.hex]);
    if (!commit.ok || (content[0] ?? "") !== origin.mainBefore || !content.includes(`ANS durable baseline ${marker}`)
      || !changed.ok || changed.stdout.trim() !== ".gitignore") return fail();
  }
  return { ok: true, value: { reuseBranch: prepared, mainOid, onTaskBranch: current === branch } };
}

async function hasDurableInitializationMarker(projectRoot: string, marker: string): Promise<boolean> {
  const markerFile = path.join(projectRoot, ".git", durableBaselineMarkerFile);
  const stat = await fs.lstat(markerFile).catch(() => undefined);
  return !!stat?.isFile() && stat.size === marker.length && await fs.readFile(markerFile, "utf8").catch(() => undefined) === marker;
}

export async function createDurableGraphBaselineGitPort(input: {
  projectRoot: string; workflowId: string; token: string; origin: DurableBaselineOrigin; definitionFile?: string;
}): Promise<DurableResult<BaselineGitPort>> {
  const { projectRoot, workflowId, origin, definitionFile } = input;
  const marker = hashSha256(`${workflowId}\0${input.token}`);
  const proof = await proveDurableBaselineState(projectRoot, workflowId, marker, origin);
  if (!proof.ok) return proof;
  return { ok: true, value: {
    ensureRepository: request => ensureRepositoryReal(request, marker, origin.repositoryBefore === "absent"),
    ensureGitignore: request => ensureGitignoreReal(request, marker),
    inspectWorktree: request => inspectWorktreeReal(request, definitionFile),
    prepareTaskBranch: async request => {
      const fresh = await proveDurableBaselineState(projectRoot, workflowId, marker, origin);
      if (!fresh.ok) return fresh;
      const branch = taskBranchName(workflowId);
      const baseOid = fresh.value.mainOid;
      if (!baseOid || request.base !== "main") return portFailure("baseline-git-init-failed", "The original main baseline is missing.");
      if (!fresh.value.reuseBranch) {
        const created = await runGit(projectRoot, ["update-ref", "--create-reflog", "-m", `ANS durable baseline ${marker}`,
          `refs/heads/${branch}`, baseOid.hex, "0".repeat(baseOid.hex.length)]);
        if (!created.ok) return portFailure("baseline-branch-exists", asMessage(created));
      }
      if (!fresh.value.onTaskBranch) {
        const switched = await runGit(projectRoot, ["switch", branch]);
        if (!switched.ok) return portFailure("baseline-repository-dirty", asMessage(switched));
      }
      return { ok: true, branch, baseOid, reused: fresh.value.reuseBranch !== undefined };
    },
  } };
}

export async function verifyDurableGraphBaseline(
  projectRoot: string, workflowId: string, token: string, origin: DurableBaselineOrigin,
): Promise<DurableResult<{ branch: string; oid: string }>> {
  const marker = hashSha256(`${workflowId}\0${token}`);
  const proof = await proveDurableBaselineState(projectRoot, workflowId, marker, origin);
  if (!proof.ok) return proof;
  return proof.value.reuseBranch && proof.value.onTaskBranch
    ? { ok: true, value: { branch: taskBranchName(workflowId), oid: proof.value.reuseBranch.hex } }
    : portFailure("workflow-baseline-reconciliation-required", "The original task branch has not been established.");
}

// ══════════════════════════════════════════════════════════════════════════════════════════════
// T3 B4.2（2026-11-10，桌面窗口）：任务级 Git 写端口（`TaskGitPort` 真实实现）
//
// 依据：实现级方案 v1.3 §6.2（Shell v5 任务级 Git 写）/§6.3（项目级临界区提交门）；
// B1 验收 AC-21、T-09；编排 B4.1 契约 `openRoleSession({ taskGit: { classifyShellDetailed, port } })`。
//
// 分工边界（单一实现，本层不复制门禁）：
//  · **写资格与命令形状判定 = 门禁引擎**（编排经 Service 出口 `classifyShellDetailed` / `matchTaskGit`
//    消费唯一实现）；桌面端口**不做写权判定**，只执行规则层已允许的固定 argv。
//  · **staged ⊆ writeSet 内容复核 + 「检查与提交同一项目级临界区」= 门禁引擎 `runTaskGitCommit`**
//    （编排执行路径在 spawn 前调用）；桌面端口只提供取锁（B3 同一把项目级锁）、当前分支、
//    锁内 staged 读取与锁内提交。
//  · 端口自身的形状校验只做**运输防御**（fail-closed，只能更严、绝不新增放行）：add 拒绝 flag/glob/`.`/
//    绝对路径/`..` 等非字面形式；commit 只接受固定 `git commit -m <message>`（拒绝 -F/--amend/-a/
//    --author/--no-verify 等）；staged 检查只执行固定的 `TASK_GIT_STAGED_INSPECTION_ARGV`。
//  · 固定 argv + sanitized env（复用 B3 `runGit`：不经 shell、清空继承 `GIT_*`、隔离 HOME/全局 config、
//    关闭 hooks、输出/时限有界）；**不 push/tag/amend/no-verify/-a/--author/-F**。
//  · 失败真实码/fail-closed：add/commit 返回真实 `ShellTaskGitCommandFacts`（保留 exitCode/stderr）；
//    staged 读取失败**抛错**（不伪装空集合），由编排执行路径转成失败事实。
// ══════════════════════════════════════════════════════════════════════════════════════════════

/**
 * 任务级 Git 写端口（请求式真实实现；`projectRoot` 由调用方给出）。
 * 生产注入形态见 `createDesktopTaskGitShellPort`（绑定项目根为编排 `TaskGitShellPort`）。
 */
export interface TaskGitPort {
  /**
   * 项目级临界区取锁——**与 B3 发布合并同一把锁**（`acquireProjectGitCriticalSection` 同一实现）。
   * 占用 ⇒ `undefined`（fail-closed、不排队）；返回的释放函数幂等。
   */
  acquireCriticalSection(projectRoot: string, owner: string): (() => void) | undefined;
  /** 应用读取的当前分支（只读；sanitized env；detached ⇒ `"(detached)"`，与门禁分支核对不符即拒）。 */
  currentBranch(request: { readonly projectRoot: string }): Promise<string>;
  /**
   * 执行固定 argv `git add -- <literal paths…>`（无锁；staged 内容检查只属 commit 门）。
   * 不接受任何 flag（`-A`/`--all`/…）、glob、`.`/`./x`、绝对路径、反斜杠、`..`/`.git` 段。
   */
  add(
    request: { readonly projectRoot: string; readonly paths: readonly string[] },
    budgets?: ShellTaskGitBudgets,
  ): Promise<ShellTaskGitCommandFacts>;
  /**
   * 在（调用方已持有的）项目级临界区内执行固定 `git diff --cached --name-only -z`，
   * 按 NUL 分隔解析为**字面项目相对路径数组**（丢弃空段）。读取失败 ⇒ 抛错（fail-closed）。
   */
  inspectStaged(request: { readonly projectRoot: string }): Promise<readonly string[]>;
  /** 在（调用方已持有的）项目级临界区内执行固定 `git commit -m <message>`（sanitized env）。 */
  commit(
    request: { readonly projectRoot: string; readonly message: string },
    budgets?: ShellTaskGitBudgets,
  ): Promise<ShellTaskGitCommandFacts>;
}

/**
 * 任务级字面路径判定（运输防御；与门禁引擎 `isTaskGitLiteralPath`/只读 Git 同一口径的**只读副本**）。
 * 权威写资格判定仍是门禁引擎 `matchTaskGit`（Service 出口唯一实现）；本函数只拒绝更多、绝不放行更多。
 * 口径：非空/≤1024/无控制字符/非 flag/非绝对或盘符/无反斜杠、路径规范 magic、glob、`..`/`.`/`.git` 段。
 */
function isTaskGitPortLiteralPath(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 1024) return false;
  if (/[\x00-\x1f\x7f]/.test(value)) return false;
  if (value.startsWith("-")) return false;
  if (value.startsWith("/") || value.startsWith("\\") || /^[A-Za-z]:/.test(value)) return false;
  if (/[\\:*?\[\]]/.test(value)) return false;
  const body = value.endsWith("/") ? value.slice(0, -1) : value;
  if (body.length === 0) return false;
  return body.split("/").every((segment) => segment !== "" && segment !== "." && segment !== ".." && segment.toLowerCase() !== ".git");
}

/** add 的运输防御（返回稳定码前缀的拒绝消息；undefined ⇒ 可执行）。 */
function taskGitAddTransportError(paths: unknown): string | undefined {
  if (!Array.isArray(paths) || paths.length === 0 || paths.length > 128) {
    return "git-task-add-not-literal: add 路径为空或超出上限（128），未执行。";
  }
  for (const value of paths) {
    if (typeof value !== "string") {
      return "git-task-add-not-literal: add 路径含非字符串，未执行。";
    }
    if (value.startsWith("-")) {
      return "git-task-add-flag-forbidden: add 不接受任何 flag（如 -A/--all/-u），未执行。";
    }
    if (!isTaskGitPortLiteralPath(value)) {
      return "git-task-add-not-literal: add 仅接受字面项目相对路径（拒绝 glob/`.`/绝对路径/`..`），未执行。";
    }
  }
  return undefined;
}

/** commit message 的运输防御（空/非字符串 ⇒ `git-commit-message-empty`）。 */
function taskGitCommitTransportError(message: unknown): string | undefined {
  if (typeof message !== "string" || message.trim() === "") {
    return "git-commit-message-empty: commit message 缺失，未执行。";
  }
  return undefined;
}

/** 只接受固定 commit argv `["git","commit","-m",message]`；其余形态（-F/--amend/-a/--author/多参）⇒ 拒绝码。 */
function readFixedCommitMessage(argv: readonly string[]): { ok: true; message: string } | { ok: false; error: string } {
  const shapeOk = Array.isArray(argv) && argv.length === 4
    && argv[0] === "git" && argv[1] === "commit" && argv[2] === "-m";
  if (!shapeOk) {
    return {
      ok: false,
      error: "git-commit-form-forbidden: commit argv 不是固定 git commit -m <message>（拒绝 -F/--amend/-a/--author 等），未执行。",
    };
  }
  const message = argv[3];
  if (typeof message !== "string" || message.trim() === "") {
    return { ok: false, error: "git-commit-message-empty: commit message 缺失，未执行。" };
  }
  return { ok: true, message };
}

/** staged 检查 argv 必须逐字等于门禁引擎的固定 argv（唯一合法来源；不另抄一份）。 */
function isFixedStagedInspectionArgv(argv: readonly string[]): boolean {
  return Array.isArray(argv)
    && argv.length === TASK_GIT_STAGED_INSPECTION_ARGV.length
    && argv.every((token, index) => token === TASK_GIT_STAGED_INSPECTION_ARGV[index]);
}

/** 执行预算（调用方给的更小上限生效；输出硬上限仍是 `GIT_OUTPUT_LIMIT`）。 */
function taskGitRunOptionsOf(budgets: ShellTaskGitBudgets | undefined): { timeoutMs?: number; outputLimit?: number } {
  const timeout = budgets?.timeoutMs;
  const output = budgets?.outputLimit;
  return {
    ...(typeof timeout === "number" && Number.isFinite(timeout) && timeout > 0 ? { timeoutMs: timeout } : {}),
    ...(typeof output === "number" && Number.isFinite(output) && output > 0 ? { outputLimit: Math.min(output, GIT_OUTPUT_LIMIT) } : {}),
  };
}

/** `runGit` 结果 → 任务级命令事实（非零退出保留真实 exitCode/stderr；内部错误/超时带 error）。 */
function taskGitFactsOf(result: GitRunResult): ShellTaskGitCommandFacts {
  if (result.ok) {
    return { exitCode: 0, stdout: result.stdout, stderr: result.stderr };
  }
  return {
    ...(result.exitCode !== null ? { exitCode: result.exitCode } : {}),
    stdout: result.stdout,
    stderr: result.stderr,
    ...(result.error !== undefined ? { error: result.error } : {}),
  };
}

/** 构造**真实**任务级 Git 端口（请求式；每条命令现场构造 sanitized env，零进程内缓存）。 */
export function createDesktopTaskGitPort(): TaskGitPort {
  return {
    acquireCriticalSection: (projectRoot, owner) => acquireProjectGitCriticalSection(projectRoot, owner),
    currentBranch: async ({ projectRoot }) => currentBranchOf(projectRoot),
    add: async ({ projectRoot, paths }, budgets) => {
      const rejected = taskGitAddTransportError(paths);
      if (rejected !== undefined) return { stdout: "", stderr: rejected, error: rejected };
      return taskGitFactsOf(await runGit(projectRoot, ["add", "--", ...paths], taskGitRunOptionsOf(budgets)));
    },
    inspectStaged: async ({ projectRoot }) => {
      const result = await runGit(projectRoot, [...TASK_GIT_STAGED_INSPECTION_ARGV]);
      if (!result.ok) {
        throw new Error(`git diff --cached --name-only -z 读取失败（fail-closed）：${asMessage(result)}`);
      }
      return result.stdout.split("\0").filter((segment) => segment !== "");
    },
    commit: async ({ projectRoot, message }, budgets) => {
      const rejected = taskGitCommitTransportError(message);
      if (rejected !== undefined) return { stdout: "", stderr: rejected, error: rejected };
      return taskGitFactsOf(await runGit(projectRoot, ["commit", "-m", message], taskGitRunOptionsOf(budgets)));
    },
  };
}

/**
 * 绑定项目根为编排 `openRoleSession` 的注入形态（`TaskGitShellPort`；B4.1 契约）。
 * run-role 以固定 argv 调用 `inspectStaged`/`commit`；本适配器再复核 argv 形状后转给真实端口
 * （形态外的 argv ⇒ 失败事实/抛错，不执行）。`acquireCriticalSection` 与 B3 发布合并共用同一把锁。
 */
export type ClaimDurableTaskGit = (request: {
  kind: "task-write" | "task-commit";
  key: string;
  expected: Readonly<Record<string, string | readonly string[]>>;
}) => Promise<DurableResult<{
  execute: boolean;
  finish(outcome: DurableEffectOutcome["outcome"], evidence: string, result?: DurableEffectOutcome["result"]): Promise<void>;
}>>;

export function createDesktopTaskGitShellPort(projectRoot: string, claimDurable?: ClaimDurableTaskGit): TaskGitShellPort {
  const root = path.resolve(projectRoot);
  const port = createDesktopTaskGitPort();
  return {
    acquireCriticalSection: (owner) => port.acquireCriticalSection(root, owner),
    currentBranch: () => port.currentBranch({ projectRoot: root }),
    add: async (paths, budgets) => {
      if (!claimDurable) return port.add({ projectRoot: root, paths }, budgets);
      const release = port.acquireCriticalSection(root, "durable-task-add");
      if (!release) return rejectedTaskGit("Git worktree is busy.");
      try {
        const invalid = taskGitAddTransportError(paths);
        if (invalid) return rejectedTaskGit(invalid);
        const diff = await runGit(root, ["diff", "HEAD", "--binary", "--no-ext-diff", "--", ...paths]);
        if (!diff.ok) return rejectedTaskGit("Files to stage could not be read.");
        const before = await durableTaskGitIndex(root);
        if (!before) return rejectedTaskGit("The actual Git index and task branch could not be verified before staging.");
        const effect = await claimDurable({ kind: "task-write", key: `git-add:v2:${hashSha256(JSON.stringify([before, paths, diff.stdout]))}`,
          expected: { ...before, paths } });
        if (!effect.ok) return rejectedTaskGit(effect.message);
        if (!effect.value.execute) {
          const matches = await runGit(root, ["diff", "--quiet", "--no-ext-diff", "--", ...paths]);
          const others = await runGit(root, ["ls-files", "--others", "--exclude-standard", "-z", "--", ...paths]);
          if (!matches.ok || !others.ok || others.stdout || !sameDurableTaskGitIndex(before, await durableTaskGitIndex(root))) {
            return rejectedTaskGit("The previous staging receipt no longer matches the actual Git index and selected files.");
          }
          return { exitCode: 0, stdout: "This staging operation is already recorded.", stderr: "" };
        }
        const result = await port.add({ projectRoot: root, paths }, budgets);
        const after = await durableTaskGitIndex(root);
        const proof = { beforeIndex: before.indexDigest, ...(after ? { afterIndex: after.indexDigest,
          afterBranch: after.branch, afterHead: after.head } : {}),
          ...(result.exitCode === undefined ? {} : { exitCode: String(result.exitCode) }) };
        if (result.exitCode === 0 && after?.branch === before.branch && after.head === before.head) {
          await effect.value.finish("succeeded", "git add returned success on the verified task branch.", proof);
          return result;
        }
        if (result.exitCode !== undefined && result.exitCode !== 0 && !result.error && sameDurableTaskGitIndex(before, after)) {
          await effect.value.finish("not-started", "git add exited unsuccessfully. The task branch, HEAD and complete index are unchanged.", proof);
          return result;
        }
        await effect.value.finish("unknown", "git add returned without proven index state.", proof);
        return result.exitCode === 0 ? { ...result, error: "Git staging requires verification of the task branch and actual index." } : result;
      } finally {
        release();
      }
    },
    inspectStaged: (argv) => {
      if (!isFixedStagedInspectionArgv(argv)) {
        throw new Error(
          "git-staged-inspection-argv-invalid: staged 检查 argv 不是应用固定的 git diff --cached --name-only -z，未执行。",
        );
      }
      return port.inspectStaged({ projectRoot: root });
    },
    commit: async (argv, budgets) => {
      const verdict = readFixedCommitMessage(argv);
      if (!verdict.ok) {
        return { stdout: "", stderr: verdict.error, error: verdict.error };
      }
      if (!claimDurable) return port.commit({ projectRoot: root, message: verdict.message }, budgets);
      const before = await durableTaskGitFacts(root);
      if (!before) return rejectedTaskGit("Task branch could not be read.");
      const paths = await port.inspectStaged({ projectRoot: root });
      const diff = await runGit(root, ["diff", "--cached", "--binary", "--no-ext-diff", before.head]);
      if (!diff.ok || paths.length === 0) return rejectedTaskGit("The staged commit diff could not be established.");
      const diffDigest = hashSha256(diff.stdout);
      const operation = hashSha256(JSON.stringify([before.branch, before.head, paths, diffDigest, verdict.message]));
      const key = `task-commit:${operation}`;
      const marker = `ANS-Durable-Operation: ${operation}`;
      const effect = await claimDurable({ kind: "task-commit", key, expected: { ...before, paths, diffDigest, marker } });
      if (!effect.ok) return rejectedTaskGit(effect.message);
      if (!effect.value.execute) return { exitCode: 0, stdout: "This task commit is already recorded.", stderr: "" };
      const result = await port.commit({ projectRoot: root, message: `${verdict.message}\n\n${marker}` }, budgets);
      const verified = await verifyDurableTaskCommit(root, { ...before, paths, diffDigest, marker });
      await effect.value.finish(verified ? "succeeded" : "unknown",
        verified ? "Task commit marker, parent and staged diff verified." : "Git returned without a proven task commit.",
        verified);
      return verified ? result : rejectedTaskGit("Task commit result requires verification.");
    },
  };
}

function rejectedTaskGit(message: string): ShellTaskGitCommandFacts {
  return { stdout: "", stderr: message, error: message };
}

async function durableTaskGitFacts(projectRoot: string): Promise<{ branch: string; head: string } | undefined> {
  const [head, branch] = await Promise.all([revParseOid(projectRoot, "HEAD"), currentBranchOf(projectRoot)]);
  return head && branch ? { branch, head: head.hex } : undefined;
}

type DurableTaskGitIndex = NonNullable<Awaited<ReturnType<typeof durableTaskGitFacts>>> & { indexDigest: string };

function sameDurableTaskGitIndex(before: DurableTaskGitIndex, after: DurableTaskGitIndex | undefined): boolean {
  return after?.branch === before.branch && after.head === before.head && after.indexDigest === before.indexDigest;
}

function sameIndexFile(before: Stats, after: Stats): boolean {
  return before.dev === after.dev && before.ino === after.ino && before.size === after.size
    && before.mtimeMs === after.mtimeMs && before.ctimeMs === after.ctimeMs;
}

function indexPathState(filePath: string): Promise<Stats | null | undefined> {
  return fs.lstat(filePath).catch((error: NodeJS.ErrnoException) => error.code === "ENOENT" ? null : undefined);
}

async function gitIndexFileDigest(filePath: string): Promise<string | undefined> {
  const before = await indexPathState(filePath);
  if (before === null) return "absent";
  if (!before?.isFile()) return undefined;
  try {
    const file = await fs.open(filePath, "r");
    try {
      if (!sameIndexFile(before, await file.stat())) return undefined;
      const hash = createHash("sha256");
      for await (const chunk of file.createReadStream({ autoClose: false })) hash.update(chunk);
      return sameIndexFile(before, await file.stat()) && sameIndexFile(before, await fs.lstat(filePath)) ? hash.digest("hex") : undefined;
    } finally {
      await file.close();
    }
  } catch {
    return undefined;
  }
}

/** Resolve the actual worktree index and include the shared file when Git uses a split index. */
async function taskGitIndexPaths(projectRoot: string) {
  const files = await runGit(projectRoot, ["rev-parse", "--path-format=absolute", "--git-path", "index", "--shared-index-path"]);
  if (!files.ok) return undefined;
  const [indexPath, sharedIndexPath, ...extra] = files.stdout.replace(/\r?\n$/, "").split(/\r?\n/);
  if (!indexPath || !path.isAbsolute(indexPath) || extra.length || sharedIndexPath && (!path.isAbsolute(sharedIndexPath)
    || !/^sharedindex\.(?:[a-f\d]{40}|[a-f\d]{64})$/.test(path.basename(sharedIndexPath)))) return undefined;
  return { indexPath, sharedIndexPath, raw: files.stdout };
}

function taskGitIndexDigest(indexPath: string, primary: string, sharedIndexPath?: string, shared?: string): string {
  return hashSha256(JSON.stringify([path.normalize(indexPath), primary, sharedIndexPath && path.normalize(sharedIndexPath), shared]));
}

async function readTaskGitIndexDigest({ indexPath, sharedIndexPath }: NonNullable<Awaited<ReturnType<typeof taskGitIndexPaths>>>) {
  const [primary, shared] = await Promise.all([gitIndexFileDigest(indexPath), sharedIndexPath ? gitIndexFileDigest(sharedIndexPath) : undefined]);
  return primary && (!sharedIndexPath || shared && shared !== "absent")
    ? taskGitIndexDigest(indexPath, primary, sharedIndexPath, shared) : undefined;
}

async function durableTaskGitIndex(projectRoot: string): Promise<DurableTaskGitIndex | undefined> {
  const [facts, files] = await Promise.all([durableTaskGitFacts(projectRoot), taskGitIndexPaths(projectRoot)]);
  if (!facts || !files) return undefined;
  const { indexPath } = files;
  if (await indexPathState(`${indexPath}.lock`) !== null) return undefined;
  const indexDigest = await readTaskGitIndexDigest(files);
  const [current, currentFiles, lock] = await Promise.all([durableTaskGitFacts(projectRoot), taskGitIndexPaths(projectRoot), indexPathState(`${indexPath}.lock`)]);
  if (!indexDigest || current?.head !== facts.head || current.branch !== facts.branch || currentFiles?.raw !== files.raw || lock !== null) return undefined;
  return { ...facts, indexDigest };
}

type A11FileProof = { readonly path: string; readonly sha256: string };
export type A11IndexExpectation = {
  branch: string; head: string; beforeIndex: string; afterIndex: string; worktreeDigest: string; paths: readonly string[];
  lockPid: string; lockFileId: string;
};

const a11GitOptions = ["-c", "core.fsmonitor=false", "-c", "core.ignoreStat=false"];
const a11GitUnreadable = "无法一致读取实际 Git 分支、提交、索引或工作区。";
const a11IndexOccupied = "原生 Git 索引锁存在或无法核验";
const a11RefOccupied = "原生 Git 引用锁存在或无法核验";

export function sameA11GitSnapshot(left: DurableA11GitObservation, right: DurableA11GitObservation): boolean {
  const fingerprint = (value: DurableA11GitObservation) => JSON.stringify([
    value.branch, value.head, value.indexDigest, value.stagedPaths, value.untrackedPaths, value.trackedDirty,
    value.worktreeDigest, value.lock?.startsWith(a11IndexOccupied) || value.lock?.startsWith(a11RefOccupied) ? value.lock : undefined,
  ]);
  return fingerprint(left) === fingerprint(right);
}

function a11FilePaths(paths: readonly string[]): boolean {
  return paths.length <= 128 && new Set(paths).size === paths.length
    && paths.every(file => isTaskGitPortLiteralPath(file) && !file.endsWith("/") && !file.split("/").some(part => part.toLowerCase() === ".ans"));
}

function sameA11Paths(actual: readonly string[] | undefined, expected: readonly string[]): boolean {
  return actual !== undefined && actual.length === expected.length
    && JSON.stringify([...actual].sort()) === JSON.stringify([...expected].sort());
}

async function a11LockFileId(file: string): Promise<string | null | undefined> {
  try {
    const info = await fs.lstat(file, { bigint: true });
    return info.isFile() && info.ino !== 0n ? `${info.dev}:${info.ino}` : undefined;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? null : undefined;
  }
}

async function a11LockFileRevision(file: string): Promise<string | null | undefined> {
  try {
    const info = await fs.lstat(file, { bigint: true });
    return hashSha256(`${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`).slice(0, 16);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? null : undefined;
  }
}

async function a11RefLockRevision(root: string, branch: string): Promise<string | undefined> {
  const names = ["--git-path", "HEAD"];
  if (branch !== "(detached)") names.push("--git-path", `refs/heads/${branch}`);
  const resolved = await runGit(root, ["rev-parse", "--path-format=absolute", ...names]);
  const files = resolved.ok ? resolved.stdout.trimEnd().split(/\r?\n/) : [];
  if (files.length !== names.length / 2 || !files.every(file => path.isAbsolute(file))) return a11RefOccupied;
  const locks = await Promise.all(files.map(file => a11LockFileRevision(`${file}.lock`)));
  if (locks.every(lock => lock === null)) return undefined;
  return `${a11RefOccupied}（${locks.map((lock, index) => lock === null ? undefined
    : `${index ? "分支" : "HEAD"} ${lock ?? "身份未知"}`).filter(Boolean).join("、")}）。`;
}

async function a11FileProof(root: string, file: string, format: "sha1" | "sha256") {
  let absolute = root;
  const parts = file.split("/");
  for (const part of parts.slice(0, -1)) {
    absolute = path.join(absolute, part);
    if (!(await fs.lstat(absolute)).isDirectory()) return undefined;
  }
  absolute = path.join(absolute, parts.at(-1)!);
  const realRoot = await fs.realpath(root);
  if (path.relative(realRoot, await fs.realpath(absolute)).split(path.sep).join("/") !== file) return undefined;
  const before = await fs.lstat(absolute);
  if (!before.isFile()) return undefined;
  const handle = await fs.open(absolute, "r");
  try {
    if (!sameIndexFile(before, await handle.stat())) return undefined;
    const content = createHash("sha256");
    const blob = createHash(format).update(`blob ${before.size}\0`);
    for await (const chunk of handle.createReadStream({ autoClose: false })) {
      content.update(chunk);
      blob.update(chunk);
    }
    if (!sameIndexFile(before, await handle.stat()) || !sameIndexFile(before, await fs.lstat(absolute))
      || path.relative(realRoot, await fs.realpath(absolute)).split(path.sep).join("/") !== file) return undefined;
    return { path: file, sha256: content.digest("hex"), blob: blob.digest("hex") };
  } finally {
    await handle.close();
  }
}

/** Actual snapshot only. Status runs with optional writes and fsmonitor disabled. */
export async function observeA11Git(projectRoot: string, paths?: readonly string[],
  retained?: { index: string; refs: true }): Promise<DurableA11GitObservation> {
  const root = path.resolve(projectRoot);
  const unavailable = { reason: a11GitUnreadable, stagedPaths: [], untrackedPaths: [], trackedDirty: true };
  try {
    const [facts, index] = await Promise.all([durableTaskGitFacts(root), taskGitIndexPaths(root)]);
    if (!facts || !index) return unavailable;
    const lockPath = `${index.indexPath}.lock`;
    const lock = await a11LockFileId(lockPath);
    const lockRevision = await a11LockFileRevision(lockPath);
    const refLock = retained?.refs ? undefined : await a11RefLockRevision(root, facts.branch);
    const occupied = lock !== null && (retained === undefined || lock !== retained.index);
    const status = await runGit(root, [...a11GitOptions, "status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames", "--ignore-submodules=none"]);
    const entries = await runGit(root, [...a11GitOptions, "ls-files", "--stage", "-v", "-z"]);
    const indexDigest = await readTaskGitIndexDigest(index);
    const lockReason = occupied ? `${a11IndexOccupied}（${lockRevision ?? "身份未知"}）。${refLock ?? ""}` : refLock;
    if (!indexDigest || !status.ok || !entries.ok) return { ...unavailable, ...facts, ...(lockReason ? { lock: lockReason } : {}) };
    const rows = parsePorcelainZ(status.stdout);
    const staged = rows.filter(row => !["?", " "].includes(row.status[0]!));
    const stagedPaths = staged.map(row => row.path).sort();
    const untrackedPaths = rows.filter(row => row.status === "??").map(row => row.path).sort();
    const indexed = new Map<string, { mode: string; oid: string }>();
    const dirtyFiles = rows.some(row => row.status !== "??" && row.status[1] !== " ");
    let invalidIndexEntries = false;
    for (const entry of entries.stdout.split("\0").filter(Boolean)) {
      const parsed = /^H (\d{6}) ([a-f\d]{40}|[a-f\d]{64}) 0\t([\s\S]+)$/.exec(entry);
      if (!parsed || indexed.has(parsed[3]!)) {
        invalidIndexEntries = true;
        continue;
      }
      indexed.set(parsed[3]!, { mode: parsed[1]!, oid: parsed[2]! });
    }
    const proofPaths = paths ?? stagedPaths;
    const files: A11FileProof[] = [];
    let proven = a11FilePaths(proofPaths);
    if (proven) for (const file of [...proofPaths].sort()) {
      const proof = await a11FileProof(root, file, facts.head.length === 64 ? "sha256" : "sha1").catch(() => undefined);
      const entry = indexed.get(file);
      const row = staged.find(item => item.path === file);
      if (!proof || (row ? row.status !== "A " || !entry || !["100644", "100755"].includes(entry.mode) || entry.oid !== proof.blob
        : !!entry || !untrackedPaths.includes(file))) {
        proven = false;
        break;
      }
      files.push({ path: proof.path, sha256: proof.sha256 });
    }
    const [latest, latestIndex] = await Promise.all([durableTaskGitFacts(root), taskGitIndexPaths(root)]);
    if (latest?.branch !== facts.branch || latest.head !== facts.head || latestIndex?.raw !== index.raw
      || await readTaskGitIndexDigest(latestIndex) !== indexDigest || await a11LockFileId(lockPath) !== lock
      || await a11LockFileRevision(lockPath) !== lockRevision
      || !retained?.refs && await a11RefLockRevision(root, facts.branch) !== refLock) return { ...unavailable, ...facts };
    const reason = lockReason ?? (dirtyFiles ? "Git 工作区仍有已跟踪改动。" : invalidIndexEntries ? "Git 索引含无法核对的条目。"
      : stagedPaths.length ? proven && untrackedPaths.length === 0 ? "原工作项提交后仍有附加文件待撤暂存。" : "暂存或工作区内容无法证明只属于原工作项。"
        : "实际 Git 索引和已跟踪工作区已清洁。");
    return { ...facts, indexDigest, stagedPaths, untrackedPaths, trackedDirty: dirtyFiles || invalidIndexEntries, reason, ...(lockReason ? { lock: lockReason } : {}),
      ...(proven ? { files, worktreeDigest: hashSha256(JSON.stringify(files)) } : {}) };
  } catch {
    return unavailable;
  }
}

async function prepareA11Ref(root: string, command: string, privateGitDir?: string) {
  const hooksDir = path.join(root, ".ans", "git-home", "hooks-empty");
  const child = spawn("git", ["-c", `core.hooksPath=${hooksDir}`, "-c", "core.filesRefLockTimeout=0", "-c", "core.packedRefsTimeout=0",
    ...(privateGitDir ? [`--git-dir=${privateGitDir}`] : []), "update-ref", "--stdin"], {
    cwd: root, env: await sanitizedGitEnv(root), shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
  });
  const stdout = createInterface({ input: child.stdout });
  child.stderr.resume();
  child.stdin.on("error", () => undefined);
  let alive = true;
  const exited = new Promise<void>(resolve => {
    child.once("error", () => { alive = false; });
    child.once("close", () => { alive = false; resolve(); });
  });
  const prepared = await new Promise<boolean>(resolve => {
    const timeout = setTimeout(() => { resolve(false); }, GIT_TIMEOUT_MS);
    stdout.on("line", line => {
      if (line === "prepare: ok") {
        clearTimeout(timeout);
        resolve(alive);
      }
    });
    void exited.then(() => { clearTimeout(timeout); resolve(false); });
    child.stdin.write(`start\noption no-deref\n${command}\nprepare\n`);
  });
  if (!prepared) {
    child.stdin.end("abort\n");
    await exited;
    return undefined;
  }
  return {
    held: () => alive && child.exitCode === null && child.signalCode === null,
    async release() {
      child.stdin.end("abort\n");
      await exited;
    },
  };
}

async function reserveA11Refs(root: string, branch: string, head: string) {
  if (!/^ans\/task\/[a-zA-Z\d][a-zA-Z\d._/-]*$/.test(branch) || !/^(?:[a-f\d]{40}|[a-f\d]{64})$/.test(head)) return undefined;
  const ref = `refs/heads/${branch}`;
  if (!(await runGit(root, ["check-ref-format", ref])).ok) return undefined;
  const format = await runGit(root, ["rev-parse", "--show-ref-format"]);
  const common = await runGit(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const commonDir = common.ok ? common.stdout.trim() : "";
  if (!format.ok || format.stdout.trim() !== "files" || !path.isAbsolute(commonDir)) return undefined;

  // The files backend automatically adds HEAD to an update of its referent. Use a detached private
  // Git context with the same common directory to verify the branch separately from the real HEAD.
  const temporary = await fs.mkdtemp(path.join(tmpdir(), "ans-a11-ref-"));
  const headFile = path.join(temporary, "HEAD");
  const commonFile = path.join(temporary, "commondir");
  let headRef: Awaited<ReturnType<typeof prepareA11Ref>>;
  let branchRef: Awaited<ReturnType<typeof prepareA11Ref>>;
  let released = false;
  const release = async () => {
    if (released) return;
    released = true;
    try {
      await branchRef?.release();
    } finally {
      try {
        await headRef?.release();
      } finally {
        await fs.unlink(headFile).catch(() => undefined);
        await fs.unlink(commonFile).catch(() => undefined);
        await fs.rmdir(temporary);
      }
    }
  };
  try {
    await fs.writeFile(headFile, `${head}\n`, { flag: "wx" });
    await fs.writeFile(commonFile, `${commonDir}\n`, { flag: "wx" });
    const argv = ["rev-parse", "--path-format=absolute", "--git-path", ref];
    const actual = await runGit(root, argv);
    const detached = await runGit(root, [`--git-dir=${temporary}`, ...argv]);
    if (!actual.ok || !detached.ok || !path.isAbsolute(actual.stdout.trim())
      || path.relative(actual.stdout.trim(), detached.stdout.trim()) !== "") return undefined;
    headRef = await prepareA11Ref(root, `symref-verify HEAD ${ref}`);
    if (!headRef?.held()) return undefined;
    branchRef = await prepareA11Ref(root, `verify ${ref} ${head}`, temporary);
    if (!branchRef?.held() || !headRef.held()) return undefined;
    return { held: () => headRef!.held() && branchRef!.held(), release };
  } finally {
    if (!headRef?.held() || !branchRef?.held()) await release();
  }
}

function previousA11HolderDead(pid: string): boolean {
  if (!/^[1-9]\d{0,9}$/.test(pid) || Number(pid) > 0x7fffffff) return false;
  try {
    process.kill(Number(pid), 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
}

async function recoverA11OwnedResidual(indexPath: string, lockId: string, expected: A11IndexExpectation): Promise<Buffer | undefined> {
  const lock = `${indexPath}.lock`;
  if (lockId !== expected.lockFileId || !previousA11HolderDead(expected.lockPid)) return undefined;
  const digest = await gitIndexFileDigest(lock);
  if (!digest || taskGitIndexDigest(indexPath, digest) !== expected.afterIndex) return undefined;
  const replacement = await fs.readFile(lock);
  if (hashSha256(replacement) !== digest || await a11LockFileId(lock) !== lockId) return undefined;
  await fs.unlink(lock);
  return replacement;
}

async function reserveA11Index(indexPath: string, replacement?: Buffer) {
  if (typeof await a11LockFileId(indexPath) !== "string") return undefined;
  const lockPath = `${indexPath}.lock`;
  const handle = await fs.open(lockPath, "wx");
  let id: string | undefined;
  try {
    const info = await handle.stat({ bigint: true });
    if (info.ino !== 0n) id = `${info.dev}:${info.ino}`;
    if (!id || await a11LockFileId(lockPath) !== id) return undefined;
    if (replacement) {
      await handle.writeFile(replacement);
      await handle.sync();
    }
  } catch (error) {
    await handle.close();
    if (id && await a11LockFileId(lockPath) === id) await fs.unlink(lockPath);
    throw error;
  } finally {
    await handle.close();
  }
  return {
    id,
    async exchange(stillCurrent: () => boolean) {
      if (await a11LockFileId(lockPath) !== id || !stillCurrent()) return false;
      await fs.rename(lockPath, indexPath);
      return true;
    },
    async release() {
      if (await a11LockFileId(lockPath) === id) await fs.unlink(lockPath);
    },
  };
}

/** Derive the private full index by removing only the approved appended leaf entries. */
async function prepareA11Index(root: string, indexPath: string, head: string, paths: readonly string[]): Promise<Buffer | undefined> {
  const temporary = await fs.mkdtemp(path.join(tmpdir(), "ans-a11-index-"));
  const indexFile = path.join(temporary, "index");
  try {
    await fs.copyFile(indexPath, indexFile);
    const updated = await runGit(root, [...a11GitOptions, "--literal-pathspecs", "-c", "core.splitIndex=false",
      "update-index", "--no-split-index", "--force-remove", "--", ...paths], { indexFile });
    if (!updated.ok) return undefined;
    const verified = await runGit(root, [...a11GitOptions, "diff", "--cached", "--quiet", "--no-ext-diff", head, "--"], { indexFile });
    return verified.ok ? await fs.readFile(indexFile) : undefined;
  } finally {
    await fs.unlink(indexFile).catch(() => undefined);
    await fs.unlink(`${indexFile}.lock`).catch(() => undefined);
    await fs.rmdir(temporary);
  }
}

/** Reconcile once under the same project lock used by governed task Git and the release gate. */
export async function recoverA11Index(input: {
  projectRoot: string;
  branch: string;
  head: string;
  recovery?: { afterIndex: string; paths: readonly string[]; writes: readonly A11FileProof[] };
  expected?: A11IndexExpectation;
  allowManualWithExisting?: boolean;
  isCurrent: () => boolean;
  claim: (expected: A11IndexExpectation) => Promise<boolean>;
  settle: (observation: DurableA11GitObservation | undefined) => Promise<boolean>;
  resume: (observation: DurableA11GitObservation) => Promise<boolean>;
}): Promise<DurableA11GitObservation> {
  const { branch, head, recovery, expected } = input;
  const root = path.resolve(input.projectRoot);
  const paths = recovery?.paths;
  const releaseProject = acquireProjectGitCriticalSection(root, "a11-index-recovery");
  if (!releaseProject) {
    const observation = await observeA11Git(root, paths);
    const lock = "当前项目已有受治理的 Git 操作。";
    return { ...observation, lock, reason: lock };
  }
  let activeClaim = false;
  let reference: Awaited<ReturnType<typeof reserveA11Refs>>;
  let indexLock: Awaited<ReturnType<typeof reserveA11Index>>;
  let observation: DurableA11GitObservation;
  try {
    observation = await observeA11Git(root, paths);
    const sameCandidate = (value: DurableA11GitObservation) => value.branch === branch && value.head === head
      && !!value.indexDigest && !value.trackedDirty;
    if (!input.isCurrent() || !sameCandidate(observation)) {
      return observation.branch && observation.head && (observation.branch !== branch || observation.head !== head)
        ? { ...observation, reason: "实际 Git 分支或当前提交与原工作项不符。" } : observation;
    }
    const index = await taskGitIndexPaths(root);
    if (!index) return observation;
    const sameFiles = (value: DurableA11GitObservation) => !!value.worktreeDigest && !!recovery
      && JSON.stringify(value.files) === JSON.stringify([...recovery.writes].sort((a, b) => a.path < b.path ? -1 : a.path === b.path ? 0 : 1));
    const completeBefore = (value: DurableA11GitObservation) => !!recovery && sameCandidate(value)
      && value.indexDigest === recovery.afterIndex && sameA11Paths(value.stagedPaths, recovery.paths)
      && value.untrackedPaths?.length === 0 && sameFiles(value);
    const completeAfter = (value: DurableA11GitObservation, intent: A11IndexExpectation) => sameCandidate(value)
      && value.indexDigest === intent.afterIndex && value.stagedPaths.length === 0 && sameA11Paths(value.untrackedPaths, intent.paths)
      && sameFiles(value) && value.worktreeDigest === intent.worktreeDigest;
    const clean = observation.stagedPaths.length === 0;
    if (!clean && !completeBefore(observation)) return observation;
    if (observation.lock && (!expected || !completeBefore(observation) || observation.lock.includes(a11RefOccupied))) return observation;
    reference = await reserveA11Refs(root, branch, head);
    if (!reference?.held()) {
      const lock = "Git 无法保留原工作树的符号 HEAD 和批准分支引用。";
      return { ...observation, lock, reason: lock };
    }
    const stillCurrent = () => reference?.held() === true && input.isCurrent();
    if (!stillCurrent()) return observation;
    let residual: Buffer | undefined;
    if (observation.lock && expected) {
      const lock = await a11LockFileId(`${index.indexPath}.lock`);
      if (typeof lock !== "string") return observation;
      residual = await recoverA11OwnedResidual(index.indexPath, lock, expected);
      if (!residual) return observation;
    }
    if (clean) {
      indexLock = await reserveA11Index(index.indexPath);
      if (!indexLock) return observation;
      observation = await observeA11Git(root, paths, { index: indexLock.id, refs: true });
      if (!stillCurrent() || observation.lock || !sameCandidate(observation) || observation.stagedPaths.length) return observation;
      if (expected) {
        if (completeAfter(observation, expected)) {
          if (!await input.settle(observation)) return observation;
        } else if (!input.allowManualWithExisting) return observation;
      }
      if (stillCurrent()) await input.resume(observation);
      return observation;
    }
    if (!recovery) return observation;
    const replacement = residual ?? await prepareA11Index(root, index.indexPath, head, recovery.paths);
    if (!replacement) return { ...observation, reason: "不能构造与原候选一致的索引后态。" };
    if (!stillCurrent()) return observation;
    const afterIndex = taskGitIndexDigest(index.indexPath, hashSha256(replacement));
    if (expected && (expected.afterIndex !== afterIndex || expected.beforeIndex !== recovery.afterIndex
      || expected.branch !== branch || expected.head !== head || expected.worktreeDigest !== observation.worktreeDigest
      || !sameA11Paths(expected.paths, recovery.paths))) return observation;
    indexLock = await reserveA11Index(index.indexPath, replacement);
    if (!indexLock) return observation;
    observation = await observeA11Git(root, paths, { index: indexLock.id, refs: true });
    if (!stillCurrent() || observation.lock || !completeBefore(observation) || !observation.worktreeDigest) return observation;
    const intent = { branch, head, beforeIndex: recovery.afterIndex, afterIndex, worktreeDigest: observation.worktreeDigest,
      paths: [...recovery.paths].sort(), lockPid: String(process.pid), lockFileId: indexLock.id };
    activeClaim = await input.claim(intent);
    if (!activeClaim || !stillCurrent()) return observation;
    observation = await observeA11Git(root, paths, { index: indexLock.id, refs: true });
    if (observation.lock || !completeBefore(observation) || observation.worktreeDigest !== intent.worktreeDigest
      || !await indexLock.exchange(stillCurrent)) return observation;
    indexLock = await reserveA11Index(index.indexPath);
    if (!indexLock) return observation;
    observation = await observeA11Git(root, paths, { index: indexLock.id, refs: true });
    if (!stillCurrent() || observation.lock || !completeAfter(observation, intent) || !await input.settle(observation)) return observation;
    activeClaim = false;
    if (stillCurrent()) await input.resume(observation);
    return observation;
  } catch {
    const lock = "Git 索引锁、索引交换或实际后置核验未能完成。";
    return { ...await observeA11Git(root, paths, indexLock ? { index: indexLock.id, refs: true } : undefined), lock, reason: lock };
  } finally {
    try {
      if (activeClaim) await input.settle(undefined);
    } finally {
      try {
        await indexLock?.release();
      } finally {
        try { await reference?.release(); } finally { releaseProject(); }
      }
    }
  }
}

export interface AcceptanceEnvironmentGitFacts {
  root: string;
  branch: string;
  head: string;
  indexDigest: string;
  untrackedDigest: string;
  hasManifest: boolean;
}

export interface AcceptanceWorkspaceCandidateFile {
  path: string;
  bytes: Buffer;
}

export function acceptanceDependencyParent(root: string, taskId: string): string | undefined {
  return /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,255}$/.test(taskId) ? path.join(root, ".ans", "acceptance-deps", taskId) : undefined;
}

function workspaceFilePath(value: string): boolean {
  return value.length <= 360 && value.split("/").every(part => !!part && part !== "." && part !== ".." && !/[\\<>:"|?*\x00-\x1f]|[ .]$/.test(part)
    && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part) && part.toLowerCase() !== ".git");
}

function readCandidateBlob(projectRoot: string, oid: string, env: NodeJS.ProcessEnv, remaining: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const blob = spawn("git", ["cat-file", "blob", oid], { cwd: projectRoot, env, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    const chunks: Buffer[] = [];
    let bytes = 0;
    let overflow = false;
    const timer = setTimeout(() => blob.kill(), 8_000);
    blob.stdout.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > Math.min(remaining, 32 * 1024 * 1024)) { overflow = true; blob.kill(); }
      else chunks.push(chunk);
    });
    blob.once("error", reject);
    blob.once("close", code => {
      clearTimeout(timer);
      if (code === 0 && !overflow) resolve(Buffer.concat(chunks));
      else reject(new Error("Cannot verify bounded candidate blob."));
    });
  });
}

/** Copies exact regular Git blob bytes without smudge filters or links to the source worktree. */
export async function readAcceptanceWorkspaceCandidate(projectRoot: string, candidateOid: string): Promise<AcceptanceWorkspaceCandidateFile[]> {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(candidateOid)) throw new Error("Invalid candidate OID.");
  const tree = await runGit(projectRoot, ["ls-tree", "-rz", "--full-tree", candidateOid]);
  if (!tree.ok) throw new Error("Could not read the candidate tree.");
  const entries = tree.stdout.split("\0").filter(Boolean);
  if (!entries.length || entries.length > 500) throw new Error("Candidate file inventory exceeds the workspace limit.");
  const candidateFiles: AcceptanceWorkspaceCandidateFile[] = [];
  const names = new Set<string>();
  const env = await sanitizedGitEnv(projectRoot);
  let remaining = 96 * 1024 * 1024;
  for (const entry of entries) {
    const item = /^100(?:644|755) blob ([a-f0-9]{40}|[a-f0-9]{64})\t([^\n]+)$/.exec(entry);
    if (!item || !workspaceFilePath(item[2]!) || /^(?:\.ans|node_modules)(?:\/|$)/i.test(item[2]!) || item[2]!.includes("\ufffd")
      || names.has(item[2]!.toLowerCase())) throw new Error("Candidate contains an unsupported path or non-regular object.");
    const [, oid, file] = item as unknown as [string, string, string];
    names.add(file.toLowerCase());
    const bytes = await readCandidateBlob(projectRoot, oid, env, remaining);
    const digest = createHash(oid.length === 40 ? "sha1" : "sha256").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
    if (digest !== oid) throw new Error("Candidate content does not match its Git object identity.");
    remaining -= bytes.length;
    candidateFiles.push({ path: file, bytes });
  }
  return candidateFiles;
}

/** Attest the installed toolchain that the app will later copy. npm's .bin shims are never used by the workspace runner. */
export async function inspectAcceptanceDependencies(projectRoot: string, copyTo?: string): Promise<string> {
  const source = path.join(projectRoot, "node_modules");
  const digest = createHash("sha256");
  const queues = [""];
  let files = 0;
  let byteBudget = 512 * 1024 * 1024;
  if (copyTo) await fs.mkdir(copyTo);
  for (const prefix of queues) {
    const directory = path.join(source, prefix);
    if (!(await fs.lstat(directory)).isDirectory() || path.relative(directory, await fs.realpath(directory))) {
      throw new Error("Installed dependencies contain an unsafe directory.");
    }
    const entries = (await fs.readdir(directory)).sort();
    for (const name of entries) {
      if (name === ".bin") continue;
      const relative = prefix ? `${prefix}/${name}` : name;
      if (++files > 60_000 || !workspaceFilePath(relative)) throw new Error("Installed dependencies exceed the supported inventory.");
      const file = path.join(source, relative);
      const before = await fs.lstat(file);
      if (before.isDirectory()) {
        queues.push(relative);
        if (copyTo) await fs.mkdir(path.join(copyTo, relative));
        continue;
      }
      if (!before.isFile() || before.nlink !== 1 || before.size > Math.min(byteBudget, 64 * 1024 * 1024)) {
        throw new Error("Installed dependency bytes cannot be bounded or verified.");
      }
      const bytes = await fs.readFile(file);
      const after = await fs.lstat(file);
      if (!after.isFile() || !sameIndexFile(before, after) || bytes.length !== before.size) throw new Error("An installed dependency changed while being read.");
      digest.update(JSON.stringify([relative, bytes.length, hashSha256(bytes)]) + "\n");
      byteBudget -= bytes.length;
      if (copyTo) {
        const target = path.join(copyTo, relative);
        await fs.writeFile(target, bytes, { flag: "wx", mode: before.mode & 0o777 });
      }
    }
  }
  return digest.digest("hex");
}

/** Local installation is permitted only on the intact candidate of the original task worktree. */
export async function readAcceptanceEnvironmentGit(
  projectRoot: string, branch: string, candidateOid: string,
): Promise<DurableResult<AcceptanceEnvironmentGitFacts>> {
  const drift = { ok: false as const, code: "workflow-environment-candidate-drift", message: "本地工作树、候选、分支或暂存区无法与已批准候选核对。" };
  try {
    const root = await fs.realpath(projectRoot);
    if (!path.isAbsolute(projectRoot) || path.relative(path.resolve(projectRoot), root)
      || !(await fs.lstat(projectRoot)).isDirectory() || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(candidateOid)) return drift;
    for (const entry of [".ans", ".ans/git-home", ".ans/git-home/hooks-empty", ".ans/git-home/gitconfig-empty"]) {
      const file = path.join(root, entry);
      const actual = await indexPathState(file);
      if (actual === undefined || actual && (path.relative(file, await fs.realpath(file))
        || (entry.endsWith("gitconfig-empty") ? !actual.isFile() || actual.size !== 0 || actual.nlink !== 1 : !actual.isDirectory()))) return drift;
    }
    const before = await durableTaskGitIndex(root);
    if (before?.branch !== branch || before.head !== candidateOid) return drift;
    const [top, status, indexFlags, packages, ignored, stateIgnored] = await Promise.all([
      runGit(root, ["rev-parse", "--show-toplevel"]),
      runGit(root, ["-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all", "--ignore-submodules=none"]),
      runGit(root, ["ls-files", "-v", "-z"]),
      runGit(root, ["ls-tree", "-z", candidateOid, "--", ".gitignore", "package.json", "package-lock.json", "node_modules"]),
      runGit(root, ["check-ignore", "-v", "--no-index", "--", "node_modules/"]),
      runGit(root, ["check-ignore", "-v", "--no-index", "--", ".ans/"]),
    ]);
    const flags = indexFlags.stdout.split("\0").filter(Boolean);
    const entries = status.stdout.split("\0").filter(Boolean);
    const tree = packages.stdout.split("\0").filter(Boolean);
    const hasManifest = tree.some(entry => /^100(?:644|755) blob [a-f\d]+\tpackage\.json$/.test(entry));
    if (!top.ok || path.relative(root, top.stdout.replace(/\r?\n$/, "")) || !status.ok || !indexFlags.ok
      || flags.some(entry => !entry.startsWith("H ")) || entries.some(entry => !entry.startsWith("?? "))
      || !packages.ok
      || tree.some(entry => !/^100(?:644|755) blob [a-f\d]+\t(?:\.gitignore|package(?:-lock)?\.json)$/.test(entry))
      || hasManifest && (!tree.some(entry => entry.endsWith("\t.gitignore")) || !ignored.ok || !/^\.gitignore:\d+:[^!\r\n]+\tnode_modules\/$/.test(ignored.stdout.trimEnd())
        || !stateIgnored.ok || !/^\.gitignore:\d+:[^!\r\n]+\t\.ans\/$/.test(stateIgnored.stdout.trimEnd()))
      || !sameDurableTaskGitIndex(before, await durableTaskGitIndex(root))) return drift;
    const lock = await indexPathState(path.join(root, "package-lock.json"));
    const committedLock = tree.some(entry => entry.endsWith("\tpackage-lock.json"));
    if (committedLock ? !lock?.isFile() : lock !== null) return drift;
    return { ok: true, value: { root, ...before, hasManifest, untrackedDigest: hashSha256(JSON.stringify(entries.sort())) } };
  } catch {
    return drift;
  }
}

export async function verifyDurableTaskCommit(
  projectRoot: string, expected: Readonly<Record<string, string | readonly string[]>>,
): Promise<{ oid: string; diffDigest: string } | undefined> {
  const { branch, head, paths, diffDigest, marker } = expected;
  if (typeof branch !== "string" || typeof head !== "string" || typeof diffDigest !== "string" ||
    typeof marker !== "string" || !Array.isArray(paths)) return undefined;
  const observed = await durableTaskGitFacts(projectRoot);
  if (!observed || observed.branch !== branch || observed.head === head) return undefined;
  const tip = await revParseOid(projectRoot, `refs/heads/${branch}`);
  if (!tip || tip.hex !== observed.head) return undefined;
  const [commit, diff, names] = await Promise.all([
    runGit(projectRoot, ["show", "-s", "--format=%P%n%B", tip.hex]),
    runGit(projectRoot, ["diff", "--binary", "--no-ext-diff", head, tip.hex]),
    runGit(projectRoot, ["diff", "--name-only", "-z", head, tip.hex]),
  ]);
  if (!commit.ok || !diff.ok || !names.ok) return undefined;
  const [parents, ...body] = commit.stdout.trim().split(/\r?\n/);
  const files = names.stdout.split("\0").filter(Boolean).sort();
  if (parents !== head || !body.includes(marker) || hashSha256(diff.stdout) !== diffDigest
    || JSON.stringify(files) !== JSON.stringify([...paths].sort())) return undefined;
  return { oid: tip.hex, diffDigest };
}

/** This input comes from a claimed application effect, never from a worker tool call. */
export interface ExecutionTaskWorktreeInput {
  projectRoot: string;
  worktreeRoot: string;
  workflowId: string;
  parentTaskId: string;
  taskId: string;
  workItemId: string;
  contractSha256: string;
  baseOid: string;
  paths: readonly string[];
  reconcileOnly?: boolean;
}

export interface ExecutionTaskWorktreeBinding extends Omit<ExecutionTaskWorktreeInput, "reconcileOnly"> {
  commonDir: string;
  indexPath: string;
  branch: string;
}

export interface ExecutionTaskCommitProof extends ExecutionTaskWorktreeBinding {
  commitOid: string;
  changedPaths: readonly string[];
}

export interface ExecutionIntegrationInput {
  projectRoot: string;
  workflowId: string;
  parentTaskId: string;
  contractSha256: string;
  baseOid: string;
  operationKey: string;
  /** External application-owned scratch directory, distinct from the workers. */
  worktreeRoot: string;
  definitionFile?: string;
  commits: readonly { binding: ExecutionTaskWorktreeBinding; commitOid: string }[];
  reconcileOnly?: boolean;
}

export interface ExecutionIntegrationProof {
  candidateOid: string;
  baseOid: string;
  branch: string;
  commits: readonly ExecutionTaskCommitProof[];
  changedPaths: readonly string[];
  replay: boolean;
}

type NativeExecutionRepository = { root: string; commonDir: string; gitDir: string; indexPath: string };
type ExecutionGitChange = { path: string; beforeMode: string; afterMode: string; beforeOid: string; afterOid: string };

const executionBindingFailure = () => portFailure("execution-worktree-binding-invalid", "无法核实工单的项目、Git 工作树或专用索引。");
const executionReconciliationRequired = () => portFailure("execution-git-reconciliation-required",
  "原工作项的 Git 作用尚未核实，请保留工作树、索引和分支以便对账。");
const executionGitBusy = () => portFailure("execution-git-busy", "本项目已有 Git 作用正在处理。");
const executionId = (value: unknown): value is string => typeof value === "string" && /^[\w][\w-]{0,127}$/.test(value);
const executionOid = (value: unknown): value is string => typeof value === "string" && /^(?:[a-f\d]{40}|[a-f\d]{64})$/.test(value);
const executionSha = (value: unknown): value is string => typeof value === "string" && /^[a-f\d]{64}$/.test(value);
const equalPhysicalPath = (first: string, second: string) => path.relative(first, second) === "";

function containsPhysicalPath(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep));
}

function executionCodePath(value: unknown): value is string {
  if (!isTaskGitPortLiteralPath(value)) return false;
  const file = value.replace(/\/$/, "");
  const protectedRoots = [".gitignore", ".gitattributes", ".gitmodules", ".ans", "角色卡", "governance-boundary.yaml", "docs"];
  const governance = /^(?:docs\/(?:intents|product|proposals|contracts|scheduling|governance|audit|quality|verification|acceptance|evidence|skills|mcp|workflows)(?:\/|$)|docs\/(?:workflow|bootstrap-manifest)\.md$)/i;
  return workspaceFilePath(file) && !file.includes("\uFFFD") && !file.split("/").some(part => part.toLowerCase() === ".ans")
    && !protectedRoots.includes(file.toLowerCase()) && !governance.test(file);
}

function executionScopesOverlap(left: string, right: string): boolean {
  const a = left.replace(/\/$/, "").toLowerCase(), b = right.replace(/\/$/, "").toLowerCase();
  return a === b || a.startsWith(b + "/") || b.startsWith(a + "/");
}

function executionPathOwned(file: string, granted: readonly string[]): boolean {
  return granted.some(scope => scope === file || scope.endsWith("/") && file.startsWith(scope));
}

function executionGit(root: string, environmentRoot: string, argv: readonly string[], options?: {
  input?: string; indexFile?: string; commitDate?: string;
}) {
  return runGit(root, ["-c", "core.fsmonitor=false", "-c", "core.splitIndex=false", "-c", "core.symlinks=false",
    "-c", "submodule.recurse=false", ...argv], { ...options, environmentRoot });
}

async function nativeExecutionRepository(root: string, environmentRoot: string): Promise<NativeExecutionRepository | undefined> {
  const top = await fs.realpath(root);
  if (!path.isAbsolute(root) || !equalPhysicalPath(top, root) || !(await fs.lstat(root)).isDirectory()) return;
  const result = await executionGit(root, environmentRoot, ["rev-parse", "--path-format=absolute", "--show-toplevel",
    "--git-common-dir", "--absolute-git-dir", "--git-path", "index", "--shared-index-path"]);
  if (!result.ok) return;
  const [reportedRoot, common, gitDir, index, shared, ...extra] = result.stdout.trimEnd().split(/\r?\n/);
  if (!reportedRoot || !common || !gitDir || !index || shared || extra.length
    || ![reportedRoot, common, gitDir, index].every(part => path.isAbsolute(part) && !/[\x00-\x1f]/.test(part))) return;
  const [actualRoot, commonDir, actualGitDir, indexPath] = await Promise.all([reportedRoot, common, gitDir, index].map(part => fs.realpath(part)));
  if (!equalPhysicalPath(actualRoot!, top) || !equalPhysicalPath(indexPath!, path.join(actualGitDir!, "index"))
    || !containsPhysicalPath(commonDir!, actualGitDir!) || !(await fs.lstat(index)).isFile()
    || await indexPathState(index + ".lock") !== null) return;
  return { root: top, commonDir: commonDir!, gitDir: actualGitDir!, indexPath: indexPath! };
}

async function executionRepository(projectRoot: string): Promise<NativeExecutionRepository | undefined> {
  if (!path.isAbsolute(projectRoot) || /[\x00-\x1f]/.test(projectRoot)) return;
  for (const parts of [[".ans"], [".ans", "git-home"], [".ans", "git-home", "hooks-empty"]]) {
    const state = await indexPathState(path.join(projectRoot, ...parts));
    if (state === undefined || state && !state.isDirectory()) return;
  }
  const emptyConfig = await indexPathState(path.join(projectRoot, ".ans", "git-home", "gitconfig-empty"));
  if (emptyConfig === undefined || emptyConfig && (!emptyConfig.isFile() || emptyConfig.size !== 0)) return;
  const hooks = path.join(projectRoot, ".ans", "git-home", "hooks-empty");
  if (await indexPathState(hooks) !== null && (await fs.readdir(hooks)).length) return;
  return nativeExecutionRepository(projectRoot, projectRoot);
}

async function externalExecutionDirectory(target: string, repo: NativeExecutionRepository): Promise<string | undefined> {
  if (!path.isAbsolute(target) || /[\x00-\x1f]/.test(target) || path.basename(target) === "") return;
  const root = path.resolve(target);
  const parent = await fs.realpath(path.dirname(root));
  if (!equalPhysicalPath(parent, path.dirname(root)) || !(await fs.lstat(path.dirname(root))).isDirectory()) return;
  if ([repo.root, repo.commonDir].some(other => containsPhysicalPath(other, root) || containsPhysicalPath(root, other))) return;
  const state = await indexPathState(root);
  if (state === undefined || state && (!state.isDirectory() || !equalPhysicalPath(await fs.realpath(root), root))) return;
  return root;
}

async function executionGrant(input: ExecutionTaskWorktreeInput) {
  const { workflowId, parentTaskId, taskId, workItemId, contractSha256, baseOid, paths } = input;
  if (![workflowId, parentTaskId, taskId, workItemId].every(executionId) || taskId === parentTaskId
    || !executionSha(contractSha256) || !executionOid(baseOid) || !Array.isArray(paths) || !paths.length || paths.length > 128
    || !Array.from(paths).every(executionCodePath) || paths.some((item, index) => paths.slice(0, index).some(previous => executionScopesOverlap(item, previous)))) return;
  const repo = await executionRepository(input.projectRoot);
  const worktreeRoot = repo && await externalExecutionDirectory(input.worktreeRoot, repo);
  if (!repo || !worktreeRoot) return;
  const grant = { projectRoot: repo.root, worktreeRoot, workflowId, parentTaskId, taskId, workItemId, contractSha256, baseOid, paths: [...paths].sort() };
  const key = hashSha256(JSON.stringify([grant, repo.commonDir]));
  return { repo, grant, key, branch: "ans/contract-worker/" + key };
}

type ExecutionGrant = NonNullable<Awaited<ReturnType<typeof executionGrant>>>;

async function executionStatus(root: string, projectRoot: string) {
  const state = await executionGit(root, projectRoot, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames"]);
  return state.ok ? parsePorcelainZ(state.stdout) : undefined;
}

async function regularExecutionPath(root: string, item: string): Promise<boolean> {
  const segment = item.replace(/\/$/, "").split("/");
  let next = root;
  for (const [index, name] of segment.entries()) {
    next = path.join(next, name);
    const state = await indexPathState(next);
    if (state === null) return true;
    if (!state || (index === segment.length - 1 && !item.endsWith("/") ? !state.isFile() : !state.isDirectory())) return false;
  }
  return true;
}

async function executionParent(root: string, environmentRoot: string, oid: string): Promise<string | undefined> {
  const item = await executionGit(root, environmentRoot, ["show", "-s", "--format=%P", oid]);
  const parent = item.ok ? item.stdout.trim() : undefined;
  return executionOid(parent) ? parent : undefined;
}

async function executionCheckoutAllowed(projectRoot: string): Promise<boolean> {
  // A checkout may invoke configured filters even with Git hooks disabled.
  const filters = await executionGit(projectRoot, projectRoot, ["config", "--get-regexp", "^filter\\..*\\.(process|smudge|clean)$"]);
  return !filters.ok && filters.exitCode === 1 && !filters.error && !filters.stdout && !filters.stderr;
}

async function executionMarkerEquals(file: string, value: string): Promise<boolean> {
  const state = await indexPathState(file);
  return !!state?.isFile() && state.size === Buffer.byteLength(value) && await fs.readFile(file, "utf8") === value;
}

async function observeExecutionWorktree(context: ExecutionGrant): Promise<ExecutionTaskWorktreeBinding | undefined> {
  const { repo, grant, key, branch } = context;
  if (!await executionMarkerEquals(path.join(repo.commonDir, "ans-execution-worktree-" + key), key)) return;
  const actual = await nativeExecutionRepository(grant.worktreeRoot, grant.projectRoot);
  if (!actual || !equalPhysicalPath(actual.commonDir, repo.commonDir) || equalPhysicalPath(actual.indexPath, repo.indexPath)
    || !containsPhysicalPath(path.join(repo.commonDir, "worktrees"), actual.gitDir)) return;
  const [primaryIndex, workerIndex] = await Promise.all([fs.lstat(repo.indexPath), fs.lstat(actual.indexPath)]);
  if (primaryIndex.dev === workerIndex.dev && primaryIndex.ino === workerIndex.ino) return;
  const tip = await executionGit(actual.root, repo.root, ["rev-parse", "--verify", "HEAD^{commit}"]);
  const ref = await executionGit(actual.root, repo.root, ["symbolic-ref", "HEAD"]);
  const oid = tip.ok ? tip.stdout.trim() : undefined;
  if (!ref.ok || ref.stdout.trim() !== "refs/heads/" + branch || !executionOid(oid) || !await executionCheckoutAllowed(repo.root)) return;
  if (oid !== grant.baseOid) {
    const [parent, changes] = await Promise.all([
      executionParent(actual.root, repo.root, oid), executionCommitChanges(repo.root, grant.baseOid, oid),
    ]);
    if (parent !== grant.baseOid || !changes?.length || !changes.every(item => executionPathOwned(item.path, grant.paths))) return;
  }
  const status = await executionStatus(actual.root, repo.root);
  if (!status || status.some(entry => !executionCodePath(entry.path) || !executionPathOwned(entry.path, grant.paths)
    || ["DD", "AU", "UD", "UA", "DU", "AA", "UU"].includes(entry.status))) return;
  const plain = await Promise.all([...grant.paths, ...status.map(entry => entry.path)].map(item => regularExecutionPath(actual.root, item)));
  if (!plain.every(Boolean)) return;
  return { ...grant, commonDir: actual.commonDir, indexPath: actual.indexPath, branch };
}

export async function prepareExecutionTaskWorktree(input: ExecutionTaskWorktreeInput,
  isCurrent = () => true): Promise<DurableResult<ExecutionTaskWorktreeBinding>> {
  try {
    const context = await executionGrant(input);
    if (!context || !isCurrent()) return executionBindingFailure();
    const { repo, grant, key, branch } = context;
    const release = acquireProjectGitCriticalSection(repo.root, "execution-worktree:" + key);
    if (!release) return executionGitBusy();
    try {
      const marker = path.join(repo.commonDir, "ans-execution-worktree-" + key);
      if (await indexPathState(marker) !== null || input.reconcileOnly) {
        const restored = await observeExecutionWorktree(context);
        return restored && isCurrent() ? { ok: true, value: restored } : executionReconciliationRequired();
      }
      const [head, existing, target, canCheckout] = await Promise.all([durableTaskGitIndex(repo.root),
        revParseOid(repo.root, "refs/heads/" + branch), indexPathState(grant.worktreeRoot), executionCheckoutAllowed(repo.root)]);
      if (!head || head.branch !== taskBranchName(grant.workflowId) || head.head !== grant.baseOid || existing || target !== null
        || !canCheckout || !isCurrent()) return executionBindingFailure();
      // Persist the exact local intent before Git can create either the ref or worktree.
      await fs.writeFile(marker, key, { flag: "wx", mode: 0o600, flush: true });
      if (!isCurrent()) return executionReconciliationRequired();
      const created = await executionGit(repo.root, repo.root, ["worktree", "add", "-b", branch, "--", grant.worktreeRoot, grant.baseOid]);
      if (!created.ok) return executionReconciliationRequired();
      const actual = await observeExecutionWorktree(context);
      return actual && isCurrent() ? { ok: true, value: actual } : executionReconciliationRequired();
    } finally {
      release();
    }
  } catch {
    return executionReconciliationRequired();
  }
}

export async function verifyExecutionTaskWorktree(binding: ExecutionTaskWorktreeBinding): Promise<DurableResult<ExecutionTaskWorktreeBinding>> {
  try {
    const context = await executionGrant(binding);
    const actual = context && await observeExecutionWorktree(context);
    return actual && actual.branch === binding.branch && equalPhysicalPath(actual.commonDir, binding.commonDir)
      && equalPhysicalPath(actual.indexPath, binding.indexPath) ? { ok: true, value: actual } : executionBindingFailure();
  } catch {
    return executionBindingFailure();
  }
}

async function executionCommitChanges(root: string, base: string, tip: string): Promise<ExecutionGitChange[] | undefined> {
  const result = await executionGit(root, root, ["diff-tree", "-r", "--raw", "-z", "--no-renames", "--no-abbrev", "--no-commit-id", base, tip]);
  if (!result.ok || !result.stdout.endsWith("\0")) return;
  const values = result.stdout.slice(0, -1).split("\0");
  const permittedMode = (mode: string) => mode === "100644" || mode === "100755" || mode === "000000";
  const validObject = (oid: string, mode: string) => oid.length === base.length && executionOid(oid)
    && (mode === "000000") === /^0+$/.test(oid);
  const changes: ExecutionGitChange[] = [];
  for (let index = 0; index < values.length; index += 2) {
    const header = /^:(\d{6}) (\d{6}) ([a-f\d]+) ([a-f\d]+) ([AMD])$/.exec(values[index]!);
    const file = values[index + 1];
    if (!header || !executionCodePath(file) || file.endsWith("/") || !permittedMode(header[1]!) || !permittedMode(header[2]!)
      || !validObject(header[3]!, header[1]!) || !validObject(header[4]!, header[2]!)) return;
    changes.push({ path: file, beforeMode: header[1]!, afterMode: header[2]!, beforeOid: header[3]!, afterOid: header[4]! });
  }
  return changes;
}

async function executionTaskProof(binding: ExecutionTaskWorktreeBinding, commitOid: string) {
  const actual = await verifyExecutionTaskWorktree(binding);
  if (!actual.ok || !executionOid(commitOid)) return;
  const { projectRoot, branch, baseOid, worktreeRoot, paths } = actual.value;
  const tip = await revParseOid(projectRoot, "refs/heads/" + branch);
  if (tip?.hex !== commitOid || await executionParent(projectRoot, projectRoot, commitOid) !== baseOid) return;
  const [changes, status] = await Promise.all([
    executionCommitChanges(projectRoot, baseOid, commitOid), executionStatus(worktreeRoot, projectRoot),
  ]);
  if (!changes?.length || !status || status.length || !changes.every(item => executionPathOwned(item.path, paths))) return;
  const proof: ExecutionTaskCommitProof = { ...actual.value, commitOid, changedPaths: changes.map(item => item.path).sort() };
  return { proof, changes };
}

export async function verifyExecutionTaskCommit(binding: ExecutionTaskWorktreeBinding,
  commitOid: string): Promise<DurableResult<ExecutionTaskCommitProof>> {
  try {
    const value = await executionTaskProof(binding, commitOid);
    return value ? { ok: true, value: value.proof } : portFailure("execution-worktree-commit-invalid",
      "实际工作项提交与原始基点、签发写域或已结算工作树不一致。");
  } catch {
    return executionBindingFailure();
  }
}

async function executionPrimaryClean(repo: NativeExecutionRepository, branch: string, expected: string, definitionFile?: string) {
  const [index, status] = await Promise.all([durableTaskGitIndex(repo.root), statusEntriesOf(repo.root, definitionFile, true)]);
  return index && index.branch === branch && index.head === expected && status?.length === 0 ? index : undefined;
}

const orderExecutionChanges = (a: ExecutionGitChange, b: ExecutionGitChange) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0;

async function executionCandidateMatches(root: string, base: string, candidate: string, marker: string, changes: readonly ExecutionGitChange[]) {
  const [object, delta] = await Promise.all([
    executionGit(root, root, ["show", "-s", "--format=%P%n%B", candidate]), executionCommitChanges(root, base, candidate),
  ]);
  return object.ok && object.stdout.replace(/\r\n/g, "\n").trimEnd() === base + "\nANS execution candidate\n\n" + marker
    && delta && JSON.stringify(delta.sort(orderExecutionChanges)) === JSON.stringify(changes);
}

async function createExecutionCandidate(root: string, scratch: string, base: string, marker: string, changes: readonly ExecutionGitChange[]) {
  await fs.mkdir(scratch, { mode: 0o700 });
  const indexFile = path.join(scratch, "integration.index");
  const seeded = await executionGit(root, root, ["read-tree", base], { indexFile });
  if (!seeded.ok) return;
  const removed = changes.filter(item => item.afterMode === "000000");
  const written = changes.filter(item => item.afterMode !== "000000");
  for (const entries of [removed, written]) {
    if (!entries.length) continue;
    const input = entries.map(item => item.afterMode + " " + item.afterOid + "\t" + item.path + "\0").join("");
    const result = await executionGit(root, root, ["update-index", "-z", "--index-info"], { indexFile, input });
    if (!result.ok) return;
  }
  const tree = await executionGit(root, root, ["write-tree"], { indexFile });
  const epoch = await executionGit(root, root, ["show", "-s", "--format=%ct", base]);
  const treeOid = tree.ok ? tree.stdout.trim() : undefined;
  const baseTime = epoch.ok && /^\d+$/.test(epoch.stdout.trim()) ? Number(epoch.stdout.trim()) : NaN;
  if (!executionOid(treeOid) || !Number.isSafeInteger(baseTime) || baseTime < 0) return;
  const result = await executionGit(root, root, ["-c", "commit.gpgsign=false", "commit-tree", treeOid, "-p", base,
    "-m", "ANS execution candidate", "-m", marker], { commitDate: "@" + (baseTime + 1) + " +0000" });
  const candidateOid = result.ok ? result.stdout.trim() : undefined;
  return executionOid(candidateOid) ? candidateOid : undefined;
}

export async function integrateExecutionTaskCommits(input: ExecutionIntegrationInput,
  isCurrent = () => true): Promise<DurableResult<ExecutionIntegrationProof>> {
  try {
    const { workflowId, parentTaskId, contractSha256, baseOid, operationKey, definitionFile } = input;
    if (!executionId(workflowId) || !executionId(parentTaskId) || !executionSha(contractSha256) || !executionOid(baseOid)
      || typeof operationKey !== "string" || !operationKey.trim() || operationKey.length > 256 || /[\x00-\x1f]/.test(operationKey)
      || !Array.isArray(input.commits) || !input.commits.length || input.commits.length > 64 || !isCurrent()) return executionBindingFailure();
    const repo = await executionRepository(input.projectRoot);
    const scratch = repo && await externalExecutionDirectory(input.worktreeRoot, repo);
    if (!repo || !scratch) return executionBindingFailure();
    const branch = taskBranchName(workflowId);
    const key = hashSha256(JSON.stringify([repo.root, repo.commonDir, workflowId, parentTaskId, contractSha256, baseOid, operationKey]));
    const release = acquireProjectGitCriticalSection(repo.root, "execution-integration:" + key);
    if (!release) return executionGitBusy();
    try {
      const commits: ExecutionTaskCommitProof[] = [];
      const changes: ExecutionGitChange[] = [];
      for (const { binding, commitOid } of input.commits) {
        const actual = await executionTaskProof(binding, commitOid);
        if (!actual || !equalPhysicalPath(actual.proof.projectRoot, repo.root) || !equalPhysicalPath(actual.proof.commonDir, repo.commonDir)
          || actual.proof.workflowId !== workflowId || actual.proof.parentTaskId !== parentTaskId || actual.proof.contractSha256 !== contractSha256
          || actual.proof.baseOid !== baseOid || containsPhysicalPath(actual.proof.worktreeRoot, scratch)
          || containsPhysicalPath(scratch, actual.proof.worktreeRoot) || commits.some(previous => previous.taskId === actual.proof.taskId
            || previous.workItemId === actual.proof.workItemId || previous.commitOid === commitOid
            || previous.paths.some(left => actual.proof.paths.some(right => executionScopesOverlap(left, right))))) return executionBindingFailure();
        commits.push(actual.proof);
        changes.push(...actual.changes);
      }
      commits.sort((a, b) => a.taskId < b.taskId ? -1 : a.taskId > b.taskId ? 1 : 0);
      changes.sort(orderExecutionChanges);
      const payload = hashSha256(JSON.stringify([key, scratch, commits, changes]));
      const marker = "ANS-Execution-Integration: " + payload;
      const intent = path.join(repo.commonDir, "ans-execution-integration-" + key);
      const ref = "refs/ans/execution-integration/" + key;
      const observed = await revParseOid(repo.root, ref);
      const completed = (candidateOid: string, replay: boolean): DurableResult<ExecutionIntegrationProof> =>
        ({ ok: true, value: { candidateOid, baseOid, branch, commits, changedPaths: changes.map(item => item.path), replay } });
      if (observed) {
        if (!await executionMarkerEquals(intent, payload) || !await executionCandidateMatches(repo.root, baseOid, observed.hex, marker, changes)
          || !isCurrent()) return executionReconciliationRequired();
        if (await executionPrimaryClean(repo, branch, observed.hex, definitionFile) && isCurrent()) return completed(observed.hex, true);
        if (input.reconcileOnly) return portFailure("execution-integration-not-applied", "已核实原候选，项目仍须在原作用中完成快进。");
      } else if (input.reconcileOnly || await indexPathState(intent) !== null || await indexPathState(scratch) !== null) {
        return executionReconciliationRequired();
      }
      const before = await executionPrimaryClean(repo, branch, baseOid, definitionFile);
      if (!before || !await executionCheckoutAllowed(repo.root) || !isCurrent())
        return portFailure("execution-integration-primary-dirty", "项目必须在原任务分支和原基点，且工作区及实际索引干净。");
      let candidateOid = observed?.hex;
      if (!candidateOid) {
        await fs.writeFile(intent, payload, { flag: "wx", mode: 0o600, flush: true });
        if (!isCurrent()) return executionReconciliationRequired();
        candidateOid = await createExecutionCandidate(repo.root, scratch, baseOid, marker, changes);
        if (!candidateOid || !await executionCandidateMatches(repo.root, baseOid, candidateOid, marker, changes) || !isCurrent()) return executionReconciliationRequired();
        const saved = await executionGit(repo.root, repo.root, ["update-ref", ref, candidateOid, "0".repeat(baseOid.length)]);
        if (!saved.ok) return executionReconciliationRequired();
      }
      if (!sameDurableTaskGitIndex(before, await executionPrimaryClean(repo, branch, baseOid, definitionFile)) || !isCurrent())
        return executionReconciliationRequired();
      const merged = await executionGit(repo.root, repo.root, ["merge", "--ff-only", "--no-edit", "--no-autostash", candidateOid]);
      if (!merged.ok || !await executionPrimaryClean(repo, branch, candidateOid, definitionFile) || !isCurrent()) return executionReconciliationRequired();
      return completed(candidateOid, observed !== undefined);
    } finally {
      release();
    }
  } catch {
    return executionReconciliationRequired();
  }
}
