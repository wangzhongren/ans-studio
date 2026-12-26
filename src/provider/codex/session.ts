import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createInterface } from "node:readline";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { randomUUID, createHash } from "node:crypto";
import type { ResolvedRole } from "../../model/role.ts";
import { isChiefDecisionExecutionContext, VERIFIER_TOOL_NAMES, VERIFIER_REVIEW_TOOL_NAMES, VERIFIER_REVIEW_REJECTION_MESSAGE, type VerifierReviewRejectionCode } from "../../model/runtime.ts";
import type { RuntimeAdapter, RuntimeProviderOptions, RoleSession, SessionEvent, ToolDefinition, ToolResult, RuntimeTurnOutcome, RuntimeToolEventFactsV1, RuntimeToolResultFactsV1, RuntimeToolErrorFactsV1, InstalledMcpServerV1, RuntimeNativeLifecycleFacts, RuntimeActiveToolFact, RuntimeNativeFactoryPreparation, RuntimeNativeFactoryPlanFacts } from "../../model/runtime.ts";
import { object, deferred, eventQueue, pausedDeadline, bounded, webSearchRow, mcpToolName, mcpToolCallNative, reasoningRejection, observeNativeStop, transportFailure, type CodexTransportFailure } from "../../common/codex-adapter/protocol.ts";
import type { CodexRpcConnection, CodexEngineInput, CodexEngineFactory } from "../../common/codex-adapter/protocol.ts";
import { settings, safetyConfig, safetyOverrides, effectiveConfig, verifyThread, reasoningEffortOverride, chatCompletionsEndpoint, type CodexWireApi } from "../../common/codex-adapter/config.ts";
import { prepareReasoningCatalog, readInstalledReasoningCatalog, type TemporaryReasoningCatalog } from "../../common/codex-adapter/reasoning-catalog.ts";
// 工具结果同轮附图（2026-10-27 设计 §5.3/§6.4）：`ToolResult.images` → MCP image block →
// 动态工具 `inputImage` data URL。图片字节绝不经过 redact/日志/诊断（映射纪律见该模块头注释）。
import { mapCodexToolResultImages, mapCodexDynamicContent, CODEX_IMAGE_UNAVAILABLE_NOTE } from "../../common/codex-adapter/tool-result-images.ts";
// 最小 Chat Completions 兼容传输（2026-10-27 客户补充约束；显式 opt-in，默认仍走 app-server Responses）。
import { createCodexChatSession } from "../../common/codex-adapter/chat-transport.ts";
// G-5：推理事实通道（适配器只产事实；投影单点在 Service）。事件 summary
// 用核心定格常量（Service 在投影单点强制覆盖——适配器不随载荷携带自由文本上 summary 位）。
import { REASONING_EVENT_SUMMARY } from "../../common/runtime-core/reasoning.ts";
// 整轮时限（客户裁定 2026-10-17）：`promptTimeoutMs` 只是看护到点检查时限，**不中止整轮**；
// 适配器自己的整轮上限只认「最后兜底」（缺省 1 小时、固定无 env；测试/宿主可经 `turnLastResortMs` 注入小值）。
import { DEFAULT_TURN_LAST_RESORT_MS } from "../../common/runtime-core/timeout.ts";
// Windows 瞬时句柄占用（`EBUSY`/`EPERM`/`EACCES`）的**有界重试**单一来源（§一.5 不得第二份实现）：
// 收尾删除 workRoot 时，刚退出的原生进程/在途句柄可能短暂未释放——沿原子写原语同一口径处置。
import { retryOnTransient } from "../../common/shared/atomic-write.ts";
import { createDiagnosticLogger } from "../../common/shared/diagnostics.ts";
// G-4「已安装技能」注入节：渲染单一来源在编排（installed-skills.ts）——本适配器只做「非空则整段拼接」。
import { renderInstalledSkillsSection } from "../../common/编排/installed-skills.ts";
// 判断 agent（「替我审批」/「替我决策」）结构性隔离（2026-10-18 双开关评审 §6.2/§十一 P3c）：judge 会话
// 只消费运行时核心注入的三只只读工具。allowlist 单一来源＝运行时核心导出的并集 `ALL_JUDGE_TOOL_NAMES`
// （shell 与治理判断共享读/列两名、各有一个 report 工具）；并集**只用于 allowlist，不用于装配**，
// 本适配器不另造名单。
import { ALL_JUDGE_TOOL_NAMES, GOVERNANCE_JUDGE_REPORT_TOOL } from "../../common/runtime-core/governance-judge/tools.ts";
import { SHELL_JUDGE_REPORT_TOOL, SHELL_JUDGE_TOOL_NAMES } from "../../common/runtime-core/shell-judge/tools.ts";

export type { CodexRpcConnection, CodexEngineInput, CodexEngineFactory } from "../../common/codex-adapter/protocol.ts";

interface McpPeer {
  connect(transport: unknown): Promise<void>;
  close(): Promise<void>;
}
interface McpServer extends McpPeer {
  setRequestHandler(schema: unknown, handler: (request: { params?: Record<string, unknown> }) => Promise<unknown> | unknown): void;
}
interface McpClient extends McpPeer {
  callTool(params: Record<string, unknown>, schema?: unknown, options?: Record<string, unknown>): Promise<{ content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>; isError?: boolean }>;
  listTools(): Promise<{ tools: Array<Record<string, unknown>> }>;
}
/** Allows tests to load the real MCP package from an isolated package harness. */
export interface CodexMcpModules {
  Server: new (info: Record<string, unknown>, options: Record<string, unknown>) => McpServer;
  Client: new (info: Record<string, unknown>) => McpClient;
  InMemoryTransport: { createLinkedPair(): [unknown, unknown] };
  ListToolsRequestSchema: unknown;
  CallToolRequestSchema: unknown;
}

/**
 * G-4 V2（P2）：已安装 MCP 声明 → 可装配定义（本角色全部校验/展开的单一位置）。校验面与
 * 读取器（`mcp-declarations.ts`）同口径（读者已过滤；此处纵深防御，任何越界＝上游契约破坏，
 * 装配前抛错、零副作用——沿 tools 名校验先例）。三件事：
 * · 名字 `[A-Za-z0-9_-]`、非保留（`ans`/`ans_codex` 及**规范化后**同形态）；
 * · **清洗碰撞拒绝**（P0 探针 §5.3 残余 2 的 P2 落点）：namespace 清洗 `-`→`_` 后重名（如
 *   `a-b` 与 `a_b`）⇒ 模型面 `mcp__<server>` 桥无法区分——配置侧直接拒（fail closed）；
 * · env 值展开：字面量原样；`env:NAME` 引用取 **bind 时环境快照**真值（声明文件零凭据面，
 *   真值不落盘）；引用真值缺失/空 ⇒ 该变量不带入（server 自会以启动失败走降级行，不拦会话）。
 */
export function prepareInstalledMcpServers(declared: readonly InstalledMcpServerV1[], environment: Readonly<Record<string, string | undefined>>): InstalledMcpServerV1[] {
  const normalized = new Map<string, string>();
  const prepared: InstalledMcpServerV1[] = [];
  for (const server of declared) {
    if (typeof server.name !== "string" || !/^[A-Za-z0-9_-]+$/.test(server.name)) throw new Error("Codex installed MCP server name is invalid");
    const key = server.name.replaceAll("-", "_");
    const lowered = key.toLowerCase();
    if (lowered === "ans" || lowered === "ans_codex") throw new Error(`Codex installed MCP server name is reserved: ${server.name}`);
    const collision = normalized.get(key);
    if (collision !== undefined) throw new Error(`Codex installed MCP server names collide after namespace normalization: ${collision} / ${server.name}`);
    normalized.set(key, server.name);
    if (typeof server.command !== "string" || server.command.trim() === "" || /[\u0000-\u001f\u007f]/.test(server.command)) throw new Error(`Codex installed MCP server command is invalid: ${server.name}`);
    if (!Array.isArray(server.args) || server.args.some(argument => typeof argument !== "string")) throw new Error(`Codex installed MCP server args are invalid: ${server.name}`);
    let env: Record<string, string> | undefined;
    if (server.env !== undefined) {
      env = {};
      for (const [name, value] of Object.entries(server.env)) {
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || typeof value !== "string" || value === "") throw new Error(`Codex installed MCP server env is invalid: ${server.name}`);
        if (value.startsWith("env:")) {
          const truth = environment[value.slice(4)];
          if (truth === undefined || truth === "") continue; // 真值缺失 ⇒ 不带入（server 自会降级；不拦会话）
          env[name] = truth;
        } else {
          env[name] = value;
        }
      }
    }
    prepared.push({ name: server.name, command: server.command, args: [...server.args], ...(env !== undefined ? { env } : {}) });
  }
  return prepared;
}
export interface CodexRuntimeAdapterOptions extends RuntimeProviderOptions {
  engineFactory?: CodexEngineFactory;
  mcpLoader?: () => Promise<CodexMcpModules>;
  /** Controlled environment for tests/embedding; never inherits wholesale into the child. */
  env?: Record<string, string | undefined>;
  /** Explicit executable override; default resolves the pinned @openai/codex package lazily. */
  cliPath?: string;
  /**
   * Wire protocol override: `responses` (default; pinned app-server) or `chat` (minimal Chat Completions
   * transport, 2026-10-27 customer constraint). Hosts usually set `ANS_CODEX_WIRE_API=chat` instead.
   */
  wireApi?: CodexWireApi;
  /** Test/embedding seam for the chat transport; defaults to global fetch. */
  chatFetch?: typeof fetch;
  /**
   * Server-side web search capability (R1). Fail-closed default off; explicit value overrides
   * ANS_CODEX_WEB_SEARCH (on|off). Gates only the request declaration — the webSearch item
   * mapping is always on so gateway-reported search activity is never silently dropped.
   */
  webSearch?: boolean;
}

async function loadMcp(): Promise<CodexMcpModules> {
  const names = ["@modelcontextprotocol/sdk/server/index.js", "@modelcontextprotocol/sdk/client/index.js", "@modelcontextprotocol/sdk/inMemory.js", "@modelcontextprotocol/sdk/types.js"];
  try {
    const [server, client, memory, types] = await Promise.all(names.map(name => import(name)));
    return { Server: server.Server, Client: client.Client, InMemoryTransport: memory.InMemoryTransport, ListToolsRequestSchema: types.ListToolsRequestSchema, CallToolRequestSchema: types.CallToolRequestSchema };
  } catch { throw new Error("Codex requires @modelcontextprotocol/sdk@1.32.1"); }
}

const JUDGE_TOOL_NAME_SET: ReadonlySet<string> = new Set(ALL_JUDGE_TOOL_NAMES);
const JUDGE_REPORT_TOOL_NAMES: ReadonlySet<string> = new Set([SHELL_JUDGE_REPORT_TOOL, GOVERNANCE_JUDGE_REPORT_TOOL]);
/** 判断会话的两类冻结工具集：shell judge（`report_shell_judgement`）与治理 judge（`report_governance_judgement`）。 */
type JudgeToolFlavor = "shell" | "governance";

/**
 * 判断模式工具集校验（2026-10-18 双开关评审 §6.2/§十一 P3c/AC19/AC24）：judge 会话**恰**接受运行时核心
 * 两种冻结工具集之一（各三只）：
 * · shell judge：`judge_read_file`/`judge_list_dir`/`report_shell_judgement`；
 * · 治理 judge：`judge_read_file`/`judge_list_dir`/`report_governance_judgement`。
 * allowlist 来自运行时核心并集 `ALL_JUDGE_TOOL_NAMES`（本适配器不另造名单）。写入/编辑/shell/客户交互/
 * 回交/派发工具即便被误注入也**不进入**原生工具面与 MCP 目录——装配前抛错、零副作用（fail closed）。
 * 返回值指出注入的是哪一类，用于系统提示中指明正确的 report 工具名。
 * 普通角色会话不经过本函数（逐字不变）。
 */
function assertJudgeToolSet(tools: readonly ToolDefinition[]): JudgeToolFlavor {
  const names = new Set(tools.map(tool => tool.name));
  const reports = tools.filter(tool => JUDGE_REPORT_TOOL_NAMES.has(tool.name));
  // 两种冻结集都恰三只；名字不重复；恰一只 report；每只都在运行时核心并集内。
  if (tools.length !== SHELL_JUDGE_TOOL_NAMES.length || names.size !== tools.length || reports.length !== 1 || tools.some(tool => !JUDGE_TOOL_NAME_SET.has(tool.name))) {
    throw new Error(`Codex judge session accepts only a frozen judge tool set (${ALL_JUDGE_TOOL_NAMES.join(", ")})`);
  }
  return names.has(GOVERNANCE_JUDGE_REPORT_TOOL) ? "governance" : "shell";
}

/** Chief's bounded decision context is a separate closed capability, never a judge tool set. */
function assertIsolatedToolSet(options: RuntimeProviderOptions, role?: ResolvedRole): void {
  const verifierTools = options.tools.filter(tool => VERIFIER_TOOL_NAMES.some(name => name === tool.name));
  const review = options.verifierReview;
  if (review !== undefined && (!options.verifierSession || typeof review?.confirmPrompt !== "function" || typeof review?.reject !== "function"))
    throw new Error("Codex verifier review requires a bound delivery channel");
  if (review?.ackRule === 1 && (review.rule !== 3 || typeof review.conflict !== "function" || typeof review.rejectionMessage !== "function"))
    throw new Error("Codex verifier requires the acknowledgement channel");
  if (options.verifierSession) {
    const expected = review ? VERIFIER_REVIEW_TOOL_NAMES : VERIFIER_TOOL_NAMES;
    if (options.judgeMode || options.chiefDecisionContext || options.storage ||
        (role && (role.id !== "verifier" || role.kind !== "built-in-governance")) ||
        options.tools.length !== expected.length ||
        !expected.every(name => verifierTools.some(tool => tool.name === name)) ||
        verifierTools.some(tool => typeof tool.confirmVerifierDelivery !== "function" || typeof tool.handler !== "function")) {
      throw new Error("Codex verifier requires the isolated built-in verifier and version-matched delivery-aware tools");
    }
    return;
  }
  if (verifierTools.length) throw new Error("Codex verifier tools require a bound verifier session");
  if (options.chiefDecisionContext !== undefined) {
    if (!isChiefDecisionExecutionContext(options.chiefDecisionContext) || options.judgeMode !== true
        || options.tools.length !== 1 || options.tools[0]?.name !== "decide_pending_request") {
      throw new Error("Codex bounded Chief requires a valid context and only decide_pending_request");
    }
    if (role && (role.id !== "chief" || role.kind !== "built-in-governance" || role.governanceFunction !== "chief")) {
      throw new Error("Codex bounded Chief requires the real built-in Chief role");
    }
    return;
  }
  if (options.judgeMode) assertJudgeToolSet(options.tools);
}

/** JSON-RPC transport owns the native process; importing this module starts nothing. */
async function nativeEngine(input: CodexEngineInput, cliPath?: string): Promise<CodexRpcConnection> {
  let command: string;
  let argumentsPrefix: string[];
  if (cliPath) { command = cliPath; argumentsPrefix = []; }
  else {
    let packageJson: string;
    try { packageJson = createRequire(import.meta.url).resolve("@openai/codex/package.json"); }
    catch { throw new Error("Codex requires @openai/codex@0.162.1"); }
    command = process.execPath;
    argumentsPrefix = [path.join(path.dirname(packageJson), "bin/codex.js")];
  }
  const child = spawn(command, [...argumentsPrefix, "app-server", "--listen", "stdio://", "--strict-config", ...input.configOverrides.flatMap(value => ["-c", value])], {
    // Electron's executable is also our Node host for the default JS CLI. Keep
    // the isolated allowlist; explicit native CLI paths need no Electron flags.
    cwd: input.cwd, env: !cliPath && process.versions.electron ? { ...input.env, ELECTRON_RUN_AS_NODE: "1" } : input.env,
    stdio: ["pipe", "pipe", "pipe"], detached: process.platform !== "win32",
  });
  const requests = new Map<number, { resolve: (value: unknown) => void; reject: (reason: unknown) => void; timer: ReturnType<typeof setTimeout> }>();
  const listeners = new Set<(method: string, params: unknown) => void>();
  let serverHandler: ((method: string, params: unknown, request?: { signal: AbortSignal }) => Promise<Record<string, unknown>>) | undefined;
  const serverRequests = new Map<string, AbortController>();
  let sequence = 0;
  let closed = false;
  let stderr = "";
  let closePromise: Promise<void> | undefined;
  const exit = deferred<void>();
  // 'close' 仅在进程退出**且**全部 stdio 管道关闭后触发；删 cwd/workRoot 前必须等它，
  // 否则 Windows 上在途句柄未释放，rmdir 会瞬时 EBUSY（见 test/codex-adapter 真机红与 fix 记录）。
  const stdioClosed = deferred<void>();
  let exited = false;
  let didClose = false;
  let exitCode: number | undefined;
  let exitSignal: string | undefined;
  let treeVerified = false;
  let runningHandlers = 0;
  const groupExists = () => {
    if (!child.pid) return false;
    if (process.platform === "win32") return !exited;
    try { process.kill(-child.pid, 0); return true; }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ESRCH") return false;
      // EPERM is unresolved existence, never proof of teardown; wait/recheck until the deadline.
      if (code === "EPERM") return true;
      throw new Error(`Codex owned group probe failed: ${String(error)}`);
    }
  };
  const signalOwnedGroup = (signal: NodeJS.Signals) => {
    if (!child.pid) return;
    try { process.kill(process.platform === "win32" ? child.pid : -child.pid, signal); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw new Error(`Codex owned group ${signal} failed: ${String(error)}`); }
  };
  const waitOwnedGroup = async (milliseconds: number) => {
    const deadline = Date.now() + milliseconds;
    while (groupExists()) {
      if (Date.now() >= deadline) throw new Error("Codex owned process tree cleanup timed out");
      await new Promise<void>(resolve => setTimeout(resolve, 5));
    }
    await bounded(exit.promise, Math.max(1, deadline - Date.now()), "process exit");
  };
  child.stderr.on("data", data => { stderr = (stderr + data.toString()).slice(-8192); });
  const rejectPending = (error: Error) => {
    closed = true;
    for (const request of requests.values()) { clearTimeout(request.timer); request.reject(error); }
    requests.clear();
    for (const controller of serverRequests.values()) controller.abort();
    serverRequests.clear();
    for (const listener of listeners) listener("ans/transportClosed", { message: error.message });
  };
  child.on("error", error => { exited = true; rejectPending(error); exit.resolve(); });
  child.on("exit", (code, signal) => { exited = true; exitCode = code ?? undefined; exitSignal = signal ?? undefined; rejectPending(new Error(`Codex app-server exited (${code ?? "signal"}): ${stderr}`)); exit.resolve(); });
  child.on("close", () => { didClose = true; stdioClosed.resolve(); });
  const lines = createInterface({ input: child.stdout });
  const send = (value: Record<string, unknown>) => {
    if (closed || !child.stdin.writable) throw new Error("Codex app-server transport is closed");
    child.stdin.write(JSON.stringify(value) + "\n");
  };
  lines.on("line", line => {
    let message: Record<string, unknown>;
    try { message = object(JSON.parse(line), "JSON-RPC"); }
    catch { rejectPending(new Error("Codex app-server emitted invalid JSON-RPC")); child.kill(); return; }
    if (typeof message.method === "string") {
      if (message.id !== undefined) {
        const requestController = new AbortController();
        const requestKey = String(message.id);
        serverRequests.set(requestKey, requestController);
        runningHandlers++;
        Promise.resolve().then(() => {
          if (!serverHandler) throw new Error("Codex server request has no governed handler");
          return serverHandler(message.method as string, message.params, { signal: requestController.signal });
        }).then(result => {
          if (!closed) send({ id: message.id, result });
        }, () => {
          if (!closed) send({ id: message.id, error: { code: -32601, message: "ANS rejected unsupported native request" } });
        }).finally(() => { runningHandlers--; serverRequests.delete(requestKey); }).catch(error => {
          rejectPending(error instanceof Error ? error : new Error("Codex server response failed")); child.kill();
        });
      } else {
        if (message.method === "serverRequest/resolved") {
          const resolved = object(message.params ?? {}, "resolved request");
          serverRequests.get(String(resolved.requestId))?.abort();
        }
        for (const listener of listeners) listener(message.method, message.params);
      }
    } else if (typeof message.id === "number" && requests.has(message.id)) {
      const pending = requests.get(message.id)!;
      requests.delete(message.id); clearTimeout(pending.timer);
      if (message.error) pending.reject(new Error(String(object(message.error).message ?? "Codex RPC failed")));
      else pending.resolve(message.result);
    }
  });
  return {
    inspectLifecycle() {
      const verified = treeVerified && didClose && runningHandlers === 0;
      return {
        transport: { kind: "owned-process", state: didClose && runningHandlers === 0 ? "closed" : closed ? "unknown" : "open" },
        processes: [{ id: `codex-native:${child.pid ?? "unspawned"}`, kind: "native", ...(child.pid ? { pid: child.pid } : {}), state: exited ? "exited" : "running", treeStatus: verified ? "verified" : "unknown", ...(exitCode !== undefined ? { exitCode } : {}), ...(exitSignal ? { signal: exitSignal } : {}) }],
        processCoverage: verified ? "complete" : "unknown",
        reasons: [...(!verified ? ["native-owned-tree-not-verified"] : []), ...(runningHandlers ? ["native-rpc-handler-running"] : [])],
      };
    },
    request(method, params) {
      if (closed) return Promise.reject(new Error("Codex app-server transport is closed"));
      const id = ++sequence;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { requests.delete(id); reject(new Error(`Codex ${method} timed out`)); }, input.timeoutMs);
        requests.set(id, { resolve, reject, timer });
        try { send({ id, method, params }); } catch (error) { clearTimeout(timer); requests.delete(id); reject(error); }
      });
    },
    notify(method, params) { send({ method, params }); },
    onNotification(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    onServerRequest(handler) { serverHandler = handler; },
    close() { return closePromise ??= (async () => {
      closed = true;
      for (const pending of requests.values()) { clearTimeout(pending.timer); pending.reject(new Error("Codex transport closed")); }
      requests.clear();
      for (const controller of serverRequests.values()) controller.abort();
      serverRequests.clear();
      try {
        if (process.platform === "win32") {
          // Kill the tree before terminating its wrapper; Windows SIGTERM does not forward.
          // 平台真值（v1.3.0 CI 实证，run 38924209553）：windows-2025 全量测试峰值并行时，
          // taskkill.exe 的 spawn+kill+exit 超出过原 120ms 上界（同 CI 内同 close 路径的姊妹
          // 原生进程用例轻负载时序位通过）——120ms 是过紧的假失败源（杀树本身未失败，是等待
          // 上限误伤）。放宽到平台现实值 2000ms，仍为**有界**（真挂起照限如实失败）；后续
          // 80/80ms 等待为 EBUSY 修复的有意收紧、沿用不动。
          if (!exited && child.pid) {
            const killer = spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
            await bounded(new Promise<void>((resolve, reject) => {
              killer.once("error", reject);
              killer.once("exit", code => { if (code === 0) resolve(); else reject(new Error("Codex owned Windows process tree cleanup failed")); });
            }), 2000, "Windows process cleanup");
            treeVerified = true;
          }
          child.stdin.destroy();
          await bounded(exit.promise, 80, "Windows process exit");
          // 等 stdio 管道全关（'close' 蕴含 'exit'）；此后 workRoot 的目录锁才可能被 OS 释放。
          await bounded(stdioClosed.promise, 80, "Windows stdio close");
          return;
        }
        signalOwnedGroup("SIGTERM");
        child.stdin.destroy();
        try { await waitOwnedGroup(100); }
        catch (graceError) {
          try { signalOwnedGroup("SIGKILL"); }
          catch (forceError) { throw new Error(`${String(graceError)}; ${String(forceError)}`); }
          await waitOwnedGroup(80);
        }
        // 与 Windows 分支同序：进程组已消失后仍等 stdio 管道关闭再允许删目录。
        await bounded(stdioClosed.promise, 80, "process stdio close");
        treeVerified = !groupExists();
      }
      finally { lines.close(); }
    })(); },
  };
}

interface TurnState {
  recoveryAttempt?: number;
  transportFailure?: CodexTransportFailure;
  firstFailureAt?: number;
  toolSeen?: boolean;
  clearRequestTimer?: () => void;
  reviewInput?: string;
  reviewConfirmed?: boolean;
  ansId: string;
  coreTurnId?: string;
  rawSettled?: ReturnType<typeof deferred<void>>;
  terminalSeen?: boolean;
  nativeId?: string;
  controller: AbortController;
  ready: ReturnType<typeof deferred<string>>;
  done: ReturnType<typeof deferred<RuntimeTurnOutcome>>;
  terminal: ReturnType<typeof deferred<void>>;
  reason?: RuntimeTurnOutcome;
  failure?: string;
  failureFacts?: unknown;
  completed: boolean;
  stopping?: Promise<void>;
  calls: Set<string>;
  searchCalls: number;
  /** G-5 降级闸：该轮是否已产出任何模型内容（产出前才允许「去参数重发」——设计 §七）。 */
  outputSeen: boolean;
  /** G-5：reasoning item 的真实起点（item/started.startedAtMs，按 item id——durationMs 只取真实信号）。 */
  reasoningStarted: Map<string, number>;
}

const verifierDisabledFeatures = ["view_image", "image_generation", "goals", "default_mode_request_user_input", "sleep_tool", "skill_search", "tool_suggest"];

// Model metadata can add apply_patch and other tools even when the process features are off.
// Use only the pinned CLI's metadata (including an existing effort-compatibility candidate).
async function verifierCatalog(workRoot: string, compatibility?: TemporaryReasoningCatalog) {
  let catalog: Record<string, unknown>;
  if (compatibility) catalog = object(JSON.parse(await readFile(compatibility.path, "utf8")));
  else catalog = object(await readInstalledReasoningCatalog());
  if (!Array.isArray(catalog.models) || !catalog.models.length) throw new Error("Codex verifier model metadata unavailable");
  const models = catalog.models.map(entry => ({
    ...object(entry), apply_patch_tool_type: null, experimental_supported_tools: [], tool_mode: null,
    multi_agent_version: null, multi_agent_reasoning_effort: null, supports_reasoning_effort_updates: false,
    supports_parallel_tool_calls: false, use_responses_lite: false, truncation_policy: { mode: "bytes", limit: 65536 },
  }));
  const file = path.join(workRoot, "verifier-" + randomUUID() + ".json");
  await writeFile(file, JSON.stringify({ ...catalog, models }), { mode: 0o600, flag: "wx" });
  return file;
}

function resolveCodexBinding(options: CodexRuntimeAdapterOptions) {
  const environmentSnapshot = { ...(options.env ?? process.env) };
  const isolated = options.judgeMode === true || options.verifierSession === true;
  const config = settings(isolated ? { ...options, webSearch: false } : options, environmentSnapshot);
  const installedServers = prepareInstalledMcpServers(isolated ? [] : options.installedMcpServers ?? [], environmentSnapshot);
  return { environmentSnapshot, config, installedServers };
}

/** Private equality guards retain credentials only in memory; they never hash or publish them. */
function captureCodexPlanValue(read: () => unknown, ancestors = new Set<object>()): () => boolean {
  const initial = read();
  if (!initial || typeof initial !== "object") return () => read() === initial;
  const prototype = Object.getPrototypeOf(initial);
  if (prototype !== Object.prototype && prototype !== Array.prototype && prototype !== null) return () => read() === initial;
  if (ancestors.has(initial)) throw new Error("Codex cyclic preparation input");
  const next = new Set(ancestors).add(initial);
  const keys = Object.keys(initial);
  const checks = keys.map(key => captureCodexPlanValue(() => {
    const current = read();
    return current && typeof current === "object" ? (current as Record<string, unknown>)[key] : undefined;
  }, next));
  return () => { const current = read(); return !!current && typeof current === "object"
    && Object.getPrototypeOf(current) === prototype && Object.keys(current).length === keys.length
    && keys.every(key => Object.hasOwn(current, key)) && checks.every(check => check()); };
}

type PreparedCodexBinding = ReturnType<typeof resolveCodexBinding> & {
  role: ResolvedRole;
  isCurrent(role: ResolvedRole): boolean;
  factoryPlan: { planId: string; configDigest: string };
};

/** Plan the same resolved branch that will bind; preparing performs no external construction. */
export function prepareCodexRuntimeAdapter(options: RuntimeProviderOptions, role: ResolvedRole): RuntimeNativeFactoryPreparation {
  const nativeOptions = options as CodexRuntimeAdapterOptions;
  const planId = randomUUID();
  let resolved: ReturnType<typeof resolveCodexBinding> | undefined;
  let current = () => false;
  let sealedOptions: CodexRuntimeAdapterOptions | undefined;
  let sealedRole: ResolvedRole | undefined;
  const reasons: string[] = [];
  let appTools: string[] = [];
  try {
    const optionsCurrent = captureCodexPlanValue(() => options);
    const roleCurrent = captureCodexPlanValue(() => role);
    const capturedFetch = globalThis.fetch;
    resolved = resolveCodexBinding(nativeOptions);
    const capturedEnvironment = resolved.environmentSnapshot;
    current = () => {
      const environment = nativeOptions.env ?? process.env;
      return optionsCurrent() && roleCurrent() && globalThis.fetch === capturedFetch && Object.keys(environment).length === Object.keys(capturedEnvironment).length
        && Object.entries(capturedEnvironment).every(([name, value]) => environment[name] === value);
    };
    assertIsolatedToolSet(options, role);
    appTools = options.tools.map(tool => tool.name);
    if (new Set(appTools).size !== appTools.length || appTools.some(name => !/^[A-Za-z0-9_-]{1,60}$/.test(name))) { appTools = []; reasons.push("native-plan-invalid-tool-registry"); }
    if (resolved.config.wireApi !== "chat") reasons.push("native-plan-responses-unproven");
    if (resolved.installedServers.length) reasons.push("native-plan-mcp-unproven");
    if (resolved.config.webSearch) reasons.push("native-plan-web-search-unproven");
    if ([nativeOptions.chatFetch, nativeOptions.engineFactory, nativeOptions.mcpLoader, nativeOptions.cliPath].some(value => value !== undefined)) reasons.push("native-plan-custom-transport-unproven");
    if (reasons.length === 0) {
      sealedRole = structuredClone(role);
      sealedOptions = { ...nativeOptions, env: Object.freeze({ ...capturedEnvironment }),
        tools: options.tools.map(tool => Object.freeze({ ...tool, inputSchema: structuredClone(tool.inputSchema), ...(tool.promptGuidelines ? { promptGuidelines: [...tool.promptGuidelines] } : {}) })),
        ...(options.contextSections ? { contextSections: [...options.contextSections] } : {}), installedMcpServers: [] };
    }
  } catch { reasons.push("native-plan-configuration-unverified"); }
  const publicShape = { roleId: role.id, runtime: "codex" as const,
    factory: reasons.length ? "unknown" as const : "codex-chat" as const,
    transport: reasons.length ? "unknown" as const : "http" as const,
    wire: resolved?.config.wireApi ?? "unknown" as const, appTools,
    foreignMcpServers: resolved?.installedServers.map(server => server.name) ?? [], nativeBuiltinTools: [] as string[],
    // Only the actual HTTP-only Chat creation branch is proven to create no processes.
    plannedProcesses: [] as string[] };
  const configDigest = createHash("sha256").update(JSON.stringify(publicShape)).digest("hex");
  const facts: RuntimeNativeFactoryPlanFacts = { source: "native-factory-plan", planId, configDigest,
    status: reasons.length ? "unknown" : "observed", ...publicShape, reasons };
  if (reasons.length || !resolved || !sealedOptions || !sealedRole) return { facts, isCurrent: current };
  const roleShape = JSON.stringify(sealedRole);
  const binding: PreparedCodexBinding = { ...resolved, role: sealedRole, factoryPlan: Object.freeze({ planId, configDigest }),
    isCurrent: candidate => current() && JSON.stringify(candidate) === roleShape };
  let adapter: RuntimeAdapter;
  try { adapter = createCodexRuntimeAdapterWithBinding(sealedOptions, binding); }
  catch { return { facts: { ...facts, status: "unknown", factory: "unknown", reasons: ["native-plan-adapter-options-unverified"] }, isCurrent: current }; }
  return { facts, adapter, isCurrent: current };
}

export function createCodexRuntimeAdapter(options: CodexRuntimeAdapterOptions): RuntimeAdapter {
  return createCodexRuntimeAdapterWithBinding(options);
}

function createCodexRuntimeAdapterWithBinding(options: CodexRuntimeAdapterOptions, prepared?: PreparedCodexBinding): RuntimeAdapter {
  if (options.toolDisplayMode === "required-v1" && (typeof options.projectToolEvent !== "function" || typeof options.registerToolDisplayProfile !== "function")) {
    throw new Error("Codex required-v1 tool display requires projector/register capabilities");
  }
  const judgeMode = options.judgeMode === true;
  const verifier = options.verifierSession === true;
  const review = options.verifierReview;
  // 判断模式：装配前做结构性工具集校验（零副作用）；普通角色会话不受影响。
  assertIsolatedToolSet(options);
  const chiefDecision = options.chiefDecisionContext === undefined ? undefined : structuredClone(options.chiefDecisionContext);
  const assertMode = (role: ResolvedRole) => {
    if (Boolean(options.verifierSession) !== verifier || review !== options.verifierReview) throw new Error("Codex verifier mode changed before binding");
    assertIsolatedToolSet(options, role);
    if (JSON.stringify(options.chiefDecisionContext) !== JSON.stringify(chiefDecision)) throw new Error("Codex bounded Chief context changed before binding");
  };
  /** 判断会话的 report 工具名（每次从注入集重取：工厂与 bind 之间 options 可能被误改）。 */
  const judgeReportTool = () => assertJudgeToolSet(options.tools) === "governance" ? GOVERNANCE_JUDGE_REPORT_TOOL : SHELL_JUDGE_REPORT_TOOL;
  // G-4 installed-skills section: the render is the single orchestration source (hash/matching/bad-file
  // handling all live there). Non-empty splices the whole section verbatim as one prompt segment; empty
  // string renders nothing (zero-skill status quo stays byte-identical).
  const composeContext = async (role: ResolvedRole) => {
    assertMode(role);
    if (prepared && !prepared.isCurrent(role)) throw new Error("Codex prepared configuration is stale");
    if (prepared) role = prepared.role;
    if (verifier) {
      return { systemPrompt: [
        role.cardText,
        review ? "Use only ans_verify_* tools. Submit the current criterion with ans_verify_submit. Wait for its result before the next call."
          : "Use only ans_verify_* tools for this verification attempt. Submit each item and finish with ans_verify_finish.",
        ...(options.contextSections ?? []),
        ...options.tools.flatMap(tool => tool.promptGuidelines ?? []),
      ].join("\n\n") };
    }
    // 判断会话不拼接项目技能注入节：判断只按稳定 rubric + 按需 judge_read_file 读证据，
    // 不让角色/技能文本进入系统提示（普通角色会话逐字不变）。
    const installedSkills = judgeMode || options.projectSkills === false ? "" : renderInstalledSkillsSection(options.projectRoot, role.id);
    // 治理权力矩阵提示段（C4c，governance-authority-matrix）：由编排（C3）在会话绑定时经
    // `RuntimeProviderOptions.contextSections` 传入**已渲染**的纯展示文本。适配器只做哑拼接：
    // 不解析、不清洗、不截断、不追加声明（数据化/限长属 C1b 渲染器与 C3 快照）。
    // 判断会话即使上游误传也不拼接（与 installedSkills 同口径）；空串元素不产生片段，
    // 空数组/缺省 ⇒ 系统提示逐字不变。固定位置：角色写入边界之后、工具 promptGuidelines 之前。
    let matrixSections: readonly string[] = [];
    if (!judgeMode) {
      const contextSections = options.contextSections ?? [];
      matrixSections = contextSections.filter(section => section.length > 0);
    }
    return { systemPrompt: [
      role.cardText,
      `固定角色：${role.id}。实际项目目录：${options.projectRoot}。`,
      // 判断会话只有只读工具：明确告知可用面，避免模型在不存在的能力上反复尝试（普通会话逐字不变）。
      // 治理 judge 与 shell judge 的 report 工具名不同（并集 allowlist → 按注入集判定）；读取面相同。
      chiefDecision !== undefined
        ? `本会话是实际 Chief 身份的独立有界决策会话。Goal：仅处理此固定待决请求：${JSON.stringify(chiefDecision.request)}。只允许 ans_decide_pending_request；不扮演 judge，不把推荐项当成批准，不宣称客户本人决定；没有读文件、写入、命令、派发、客户交互或外来 MCP 工具。宿主核验 requestId/baseDigest/delegationRevision、合法选项与有限次数，失败或未决必须如实保留。`
        : judgeMode
        ? `本会话是只读判断会话：只通过 ans_ 前缀的 judge_read_file/judge_list_dir 读取项目，并用 ${judgeReportTool()} 交回结论；没有写入、命令、客户交互或派发工具。`
        : "只通过 ans_ 前缀工具执行项目读取、修改、命令、交互和回交；原生运行环境只读。派发不转移授权。",
      `角色写入边界：${JSON.stringify(role.boundary)}`,
      ...matrixSections,
      ...options.tools.flatMap(tool => tool.promptGuidelines ?? []),
      ...(installedSkills === "" ? [] : [installedSkills]),
    ].join("\n\n") };
  };

  return {
    composeContext,
    async bindRole(role) {
      if (prepared && !prepared.isCurrent(role)) throw new Error("Codex prepared configuration is stale");
      if (prepared) role = prepared.role;
      // 判断模式再校验一次（options 在工厂与 bind 之间可能被误改；仍为零副作用）。
      assertMode(role);
      // Resolve authentication, profile registration and child environment from one snapshot.
      const binding = prepared ?? resolveCodexBinding(options);
      const { environmentSnapshot, config, installedServers } = binding;
      const diagnostics = createDiagnosticLogger({ component: "provider.codex", roleId: role.id });
      // 判断模式强制关闭 server-side web search（忽略 options.webSearch 与 ANS_CODEX_WEB_SEARCH，
      // PM 评审 §6.1/A35：引擎原生工具/网络一律不得进入判断会话）。
      options.registerToolDisplayProfile?.({
        apiKeyEnvVar: config.keyName,
        credentials: [...new Set([config.keyName, ...(options.toolDisplayCredentialEnvNames ?? [])])]
          .map(name => ({ name, value: environmentSnapshot[name] })),
      });
      // 判断模式不持久化：即便上游误传 storage 也不读/不写会话记录（PM 评审 §6.3 `persistSession:false`）。
      const storage = judgeMode ? undefined : options.storage;
      if (storage && (storage.runtime !== "codex" || storage.roleId !== role.id)) throw new Error("Codex storage role/runtime mismatch");
      const toolMap = new Map(options.tools.map(tool => [tool.name, tool]));
      if (toolMap.size !== options.tools.length || options.tools.some(tool => !/^[A-Za-z0-9_-]{1,60}$/.test(tool.name))) {
        throw new Error("Codex tools require unique valid ANS names");
      }
      // G-4 V2：已安装 MCP 的校验/展开（装配前、零副作用）与白名单名集（进程/线程/目录三处恰等、降级面共用）。
      // 判断模式：外来 MCP 一律不装配（即使上游误传声明也置空——PM 评审 §6.1/A35）。
      const allowedServers = new Set(installedServers.map(server => server.name));
      // 最小 Chat Completions 兼容传输（客户 2026-10-27 补充约束；显式 `wireApi:"chat"` 或
      // `ANS_CODEX_WIRE_API=chat`）。不启动原生 app-server；原生 MCP/联网搜索在 chat 模式
      // 结构性缺席 ⇒ 非空声明/开启即 fail-closed，不静默丢弃。默认路径（responses）逐字不变。
      if (config.wireApi === "chat") {
        if (installedServers.length > 0) throw new Error("Codex chat transport does not support installed MCP servers");
        if (config.webSearch) throw new Error("Codex chat transport does not support server-side web search");
        const context = await composeContext(role);
        if (prepared && !prepared.isCurrent(role)) throw new Error("Codex prepared configuration is stale");
        return createCodexChatSession({
          role,
          diagnostics,
          systemPrompt: context.systemPrompt,
          tools: options.tools,
          verifierSession: verifier,
          verifierReview: review,
          model: config.model,
          endpoint: chatCompletionsEndpoint(config.baseUrl),
          apiKey: config.key,
          redact: config.redact,
          interactionGate: options.interactionGate,
          currentTurnId: options.currentTurnId,
          projectToolEvent: options.projectToolEvent,
          turnLastResortMs: options.turnLastResortMs ?? DEFAULT_TURN_LAST_RESORT_MS,
          requestFirstByteTimeoutMs: options.requestFirstByteTimeoutMs,
          requestIdleTimeoutMs: options.requestIdleTimeoutMs,
          fetchImpl: options.chatFetch,
          ...(prepared ? { factoryPlan: prepared.factoryPlan } : {}),
        });
      }
      // Only completed compatibility turns commit a new strategy. Every ordinary turn explicitly
      // reapplies a confirmed effort, undoing native turn/start settings left by a failed attempt.
      let confirmedEffort: string | undefined = config.reasoningEffort === "off" ? undefined : config.reasoningEffort;
      let compatibilityConfirmed = false;
      let configurationShown = false;
      let promptCount = 0;
      let defaultEffortPromise: Promise<string | undefined> | undefined;
      await storage?.validateNativeDirectory?.();
      const previous = await storage?.readLatest();
      if (previous && (previous.runtime !== "codex" || previous.roleId !== role.id)) throw new Error("Codex native session record role/runtime mismatch");
      const instanceId = randomUUID();
      const workRoot = await mkdtemp(path.join(os.tmpdir(), "ans-codex-"));
      const cwd = path.join(workRoot, "work");
      const nativeHome = storage?.nativeDirectory ?? path.join(workRoot, "native");
      let activeReasoningCatalog: TemporaryReasoningCatalog | undefined;
      let restoreOriginalCatalog = false;
      let engine: CodexRpcConnection | undefined;
      let server: McpServer | undefined;
      let client: McpClient | undefined;
      let unsubscribe: (() => void) | undefined;
      const queue = eventQueue();
      let active: TurnState | undefined;
      let disposed = false;
      let quarantined = false;
      let cleanupPromise: Promise<void> | undefined;
      let disposePromise: Promise<void> | undefined;
      let nativeId = "";
      let lastTurn: TurnState | undefined;
      let hasHistory = !!storage;
      let settledAt: string | undefined;
      let lifecycleStopping = false;
      const ownedEngines: CodexRpcConnection[] = [];
      const runningTools = new Map<string, RuntimeActiveToolFact>();
      const nativeTools = new Map<string, RuntimeActiveToolFact>();
      const calls = new Map<string, { turn: TurnState; name: string; callId: string }>();
      // The SDK echoes a result before posting it. Keep the private token off both wires.
      const pendingReplies = new Map<string, {
        tool: ToolDefinition; replyId: string; message: string;
        stage: "prepared" | "mapped" | "echoed" | "awaiting-model";
      }>();
      const confirmReplies = (turn: TurnState, terminal: boolean) => {
        for (const [callId, reply] of pendingReplies) {
          if (reply.stage !== "awaiting-model" && !(terminal && reply.stage === "echoed")) continue;
          if (turn.controller.signal.aborted || !reply.tool.confirmVerifierDelivery?.(reply.replyId, callId, reply.message)) {
            if (!turn.controller.signal.aborted) review?.conflict?.(turn.ansId, callId);
            throw new Error("Codex verifier delivery refused");
          }
          pendingReplies.delete(callId);
        }
      };
      let sequential: Promise<unknown> = Promise.resolve();
      const scrub = (value: unknown): unknown => {
        if (typeof value === "string") return config.redact(value);
        if (Array.isArray(value)) return value.map(scrub);
        if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, scrub(item)]));
        return value;
      };
      const emit = (turn: TurnState | undefined, kind: SessionEvent["kind"], summary: string, detail?: unknown) => {
        queue.push({ runtime: "codex", roleId: role.id, ...(turn ? { turnId: turn.ansId } : {}),
          ...(turn?.recoveryAttempt && { recoveryAttempt: turn.recoveryAttempt }),
          kind, summary: config.redact(summary), ...(detail === undefined ? {} : { detail: scrub(detail) }) });
      };
      // 原生越权信号单点处置（既有「command/file 工具」先例；判断模式另把 MCP/网络搜索计入同一处置）。
      const quarantineForbidden = (turn: TurnState, failure: string): void => {
        turn.failure = failure;
        quarantined = true; turn.reason = "failed"; turn.controller.abort(); turn.done.resolve("failed");
        void engine!.close().catch(error => { turn.failure = config.redact(error); });
      };
      // The SDK completes userMessage before the model POST. Require an actual
      // model message or a same-turn dynamic request in addition to that echo.
      const observeReviewResponse = (turn: TurnState) => {
        if (!review) return;
        if (!turn.reviewConfirmed) {
          if (!turn.reviewInput || !review.confirmPrompt(turn.ansId, turn.reviewInput)) {
            quarantineForbidden(turn, "Codex verifier prompt delivery could not be confirmed");
            return;
          }
          turn.reviewConfirmed = true;
          turn.reviewInput = undefined;
        }
        confirmReplies(turn, false);
      };
      // Projected display text is already protected; never recursively scrub its opaque IDs.
      const emitTool = (turn: TurnState, facts: RuntimeToolEventFactsV1, legacyKind: SessionEvent["kind"], legacySummary: string, legacyDetail: unknown) => {
        if (!options.projectToolEvent) {
          emit(turn, legacyKind, legacySummary, legacyDetail);
          return;
        }
        try {
          queue.push({ ...options.projectToolEvent({ ...facts, runtime: "codex", roleId: role.id, turnId: turn.ansId }, config.redact),
            ...(turn.recoveryAttempt && { recoveryAttempt: turn.recoveryAttempt }) });
        } catch {
          if (turn.recoveryAttempt) return;
          queue.push({ runtime: "codex", kind: "message", summary: "Tool display projection failed",
            detail: { version: 1, source: "tool-display-diagnostic", code: "PROJECTION_FAILED" } });
        }
      };
      // G-4 V2 降级面：白名单 server 未连接＝如实一行（类别化；error 只进 detail、经 scrub 且截断）。
      // 去重单点：同一会话内每个 server 至多一行（catalog 扫掠与 startupStatus 通知两路共用——不双报）。
      const reportedDegradedMcp = new Set<string>();
      const reportMcpDegraded = (name: string, state: "failed" | "cancelled", error?: unknown): void => {
        if (reportedDegradedMcp.has(name)) return;
        reportedDegradedMcp.add(name);
        const detail: Record<string, unknown> = { version: 1, source: "mcp-startup", name, state };
        const text = typeof error === "string" && error.trim() !== "" ? error : undefined;
        if (text !== undefined) detail.error = text.slice(0, 300);
        emit(undefined, "message", `已安装 MCP「${name}」未连接：${state === "failed" ? "启动失败" : "已取消"}`, detail);
      };
      const cleanup = () => cleanupPromise ??= (async () => {
        unsubscribe?.();
        const results = await Promise.allSettled([client?.close(), server?.close(), engine?.close()]);
        // engine.close 已等进程 exit+stdio close；Windows 仍可能被内核/索引器/实时防护
        // 瞬时占用 workRoot（EBUSY/EPERM/EACCES，CI 实证）——照 src/common/shared/atomic-write.ts
        // 先例做有界重试：仅瞬时码、setImmediate 让出、非瞬时立即抛、上界耗尽照抛（不吞）。
        await retryOnTransient(() => rm(workRoot, { recursive: true, force: true }));
        const failed = results.find((entry): entry is PromiseRejectedResult => entry.status === "rejected");
        if (failed) throw new Error(config.redact(failed.reason));
      })();

      try {
        await mkdir(cwd, { recursive: true });
        await storage?.prepareNativeDirectory?.();
        await mkdir(nativeHome, { recursive: true });
        await storage?.validateNativeDirectory?.();
        const provider = `ans_${instanceId.replaceAll("-", "")}`;
        // Core marks isolated direct sessions before thread construction. Only Core may replay a prompt.
        const retryPolicy = review || options.projectSkills === false ? ",request_max_retries=0,stream_max_retries=0" : "";
        const providerDefinition = `model_providers.${provider}={name="ANS Codex",base_url=${JSON.stringify(config.baseUrl)},env_key="CODEX_API_KEY",wire_api="responses",requires_openai_auth=false${retryPolicy}}`;
        const environment = { PATH: environmentSnapshot.PATH ?? path.dirname(process.execPath), CODEX_HOME: nativeHome, CODEX_API_KEY: config.key };
        const engineFactory = options.engineFactory ?? ((input: CodexEngineInput) => nativeEngine(input, options.cliPath));
        const connect = async (disabled: readonly string[], injectReasoning = true, reasoningCatalog?: TemporaryReasoningCatalog) => {
          // G-4 V2：白名单定义＋禁用集编入**同一条** `-c mcp_servers={…}`（P0 探针铁律：连续 -c 同根键覆盖不合并）。
          // G-5：`model_reasoning_effort` 为顶层标量键、独立一条（探针实证叠加无冲突）；去参数重发＝该条缺席。
          const reasoningOverride = injectReasoning ? reasoningEffortOverride(config.reasoningEffort) : undefined;
          const restricted: string[] = [];
          let catalogPath = reasoningCatalog?.path;
          if (verifier) {
            restricted.push(...verifierDisabledFeatures.map(name => `features.${name}=false`),
              "tools.experimental_request_user_input.enabled=false", "tool_output_token_limit=65536");
            catalogPath = await verifierCatalog(workRoot, reasoningCatalog);
          }
          const connected = await engineFactory({ cwd, nativeHome, env: environment, configOverrides: [...safetyOverrides(cwd, disabled, config.webSearch, installedServers), ...restricted, ...(reasoningOverride !== undefined ? [reasoningOverride] : []), ...(catalogPath ? [`model_catalog_json=${JSON.stringify(catalogPath)}`] : []), providerDefinition, `model_provider=${JSON.stringify(provider)}`], timeoutMs: options.constructTimeoutMs ?? 30000 });
          ownedEngines.push(connected);
          // Preflight has no model, thread, MCP connections, or native approval handlers.
          try {
            await connected.request("initialize", { clientInfo: { name: "ans_codex_adapter", version: "2.0.0" }, capabilities: { experimentalApi: true, explicitGatewayOauth: true } });
            connected.notify("initialized", {});
            const inspected = effectiveConfig(await connected.request("config/read", { includeLayers: false, cwd }), config.webSearch);
            if (verifier && verifierDisabledFeatures.some(name => object(inspected.config.features)[name] !== false))
              throw new Error("Codex verifier native capability isolation failed");
            return { connected, inspected };
          } catch (error) { await connected.close(); throw error; }
        };
        let connection = await connect([]);
        engine = connection.connected;
        const allServers = Object.keys(connection.inspected.servers);
        const foreignServers = allServers.filter(name => !allowedServers.has(name));
        if (foreignServers.length) {
          await engine.close();
          connection = await connect(foreignServers);
          engine = connection.connected;
        }
        // P2 恰等（进程级）：生效 enabled 集必须恰等于白名单名集（白名单外残留＝隔离不放松，拒开工；
        // 白名单自身缺失＝装配面破损，同样拒——与旧「全量 disable 后必须全空」同势、白名单空时同义）。
        const expectedEnabled = [...allowedServers].sort();
        const enabledServers = [...connection.inspected.enabled].sort();
        if (enabledServers.length !== expectedEnabled.length || enabledServers.some((name, index) => name !== expectedEnabled[index])) {
          throw new Error("Codex native MCP enabled set differs from the installed whitelist");
        }
        const modules = await (options.mcpLoader ?? loadMcp)();
        server = new modules.Server({ name: "ans_codex", version: "2.0.0" }, { capabilities: { tools: {} } });
        client = new modules.Client({ name: "ans_codex_proxy", version: "2.0.0" });
        server.setRequestHandler(modules.ListToolsRequestSchema, () => ({ tools: options.tools.map(tool => ({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema })) }));
        server.setRequestHandler(modules.CallToolRequestSchema, async request => {
          const params = object(request.params, "MCP call");
          const metadata = object(params._meta, "MCP call metadata");
          const token = metadata.ansCallToken;
          const original = typeof token === "string" ? calls.get(token) : undefined;
          if (!original || params.name !== original.name) return { isError: true, content: [{ type: "text", text: "ANS refused an unattributed MCP call" }] };
          // Capture the original state before awaiting any other call; never substitute active.signal.
          const { turn, name, callId } = original;
          const tool = toolMap.get(name)!;
          const args = object(params.arguments ?? {}, "tool arguments");
          const facts = { toolName: name, toolCallId: callId, input: { rule: tool.displayInputRule, args } };
          let displayError: RuntimeToolErrorFactsV1 | undefined;
          let handlerStarted = false;
          const execute = async (): Promise<ToolResult> => {
            if (turn.controller.signal.aborted || turn.completed || active !== turn) return { ok: false, message: "ANS refused a stopped or stale turn" };
            handlerStarted = true;
            runningTools.set(callId, { id: callId, name, turnId: turn.ansId });
            emitTool(turn, { ...facts, phase: "start", origin: "handler-start" }, "tool_call", name, { toolName: name, name, toolCallId: callId, args });
            try {
              return await tool.handler({ name, args, toolCallId: callId, signal: turn.controller.signal,
                ...(review?.rule === 3 && { verifierSourceTurnId: turn.ansId }) });
            }
            catch (error) {
              if (review?.feedbackRule === 1) throw new Error("Codex verifier handler failed");
              displayError = {};
              if (!turn.recoveryAttempt && error instanceof Error) displayError = { message: error.message };
              return { ok: false, message: turn.recoveryAttempt ? "Codex tool failed" : config.redact(error) };
            }
            finally { runningTools.delete(callId); }
          };
          // A single queue also prevents a sequential write from overlapping parallel reads/tools.
          const resultPromise = sequential.then(execute, execute);
          sequential = resultPromise.then(() => {}, () => {});
          const returned = await resultPromise;
          const result = turn.controller.signal.aborted || turn.completed
            ? { ok: false, message: "ANS refused a result from a stopped turn" }
            : returned;
          // 工具结果附图（同轮设计 §6.4）：只映射 `ok:true` 的 images；任一载荷非法 ⇒ 整批
          // fail-closed（无图 + isError + 诚实注记）。图片 data/base64 绝不进入事件事实
          // （resultFacts 只保留共享契约字段）也绝不经过 redact；只有文本走 redact。
          const imageMapping = mapCodexToolResultImages(result);
          const deliveredOk = result.ok && !imageMapping.invalid;
          const modelMessage = imageMapping.invalid ? `${result.message}${CODEX_IMAGE_UNAVAILABLE_NOTE}` : result.message;
          if (verifier && result.ok) {
            if (!result.verifierReplyId || !deliveredOk || imageMapping.images.length || Buffer.byteLength(modelMessage) > 65536 ||
                config.redact(modelMessage) !== modelMessage) {
              review?.conflict?.(turn.ansId, callId);
              throw new Error("Codex verifier result cannot be sent unchanged");
            }
            pendingReplies.set(callId, { tool, replyId: result.verifierReplyId, message: modelMessage, stage: "prepared" });
          }
          const resultFacts: RuntimeToolResultFactsV1 = { ok: deliveredOk, message: modelMessage, ...(result.execution !== undefined ? { execution: result.execution } : {}) };
          // A late callback cannot append an apparent success after that turn's settled event.
          if (!turn.completed && active === turn && (handlerStarted || !options.projectToolEvent)) {
            let source: RuntimeToolEventFactsV1 = { ...facts, phase: "result", origin: "handler-result", result: resultFacts };
            if (displayError && result === returned) source = { ...facts, phase: "result", origin: "handler-result", error: displayError };
            emitTool(turn, source, deliveredOk ? "accepted" : "denied", modelMessage, { toolName: name, name, toolCallId: callId, ok: deliveredOk });
          }
          // MCP image block 只携带 base64 与 MIME（无 data: 前缀）；动态工具层统一转 data URL。
          return { isError: !deliveredOk, content: [{ type: "text", text: config.redact(modelMessage) }, ...imageMapping.images] };
        });
        const [serverTransport, clientTransport] = modules.InMemoryTransport.createLinkedPair();
        await server.connect(serverTransport);
        await client.connect(clientTransport);
        const advertised = await client.listTools();
        if (advertised.tools.length !== options.tools.length || advertised.tools.some(tool => !toolMap.has(String(tool.name)))) {
          throw new Error("Codex local MCP tool catalog differs from injected ANS tools");
        }
        // G-5：处理器具名化——去参数重发重建引擎后需在同一位置重挂（不第二份实现）。
        const nativeToolHandler: Parameters<CodexRpcConnection["onServerRequest"]>[0] = async (method, input, requestContext) => {
          if (method === "item/commandExecution/requestApproval" || method === "item/fileChange/requestApproval") return { decision: "decline" };
          if (method === "item/permissions/requestApproval") return { permissions: {}, scope: "turn" };
          if (method === "mcpServer/elicitation/request") return { action: "cancel", content: null };
          if (method === "item/tool/requestUserInput") return { answers: {} };
          if (method !== "item/tool/call") throw new Error("ANS rejected unsupported native request");
          const params = object(input, "dynamic tool request");
          const original = active;
          const denied = (message: unknown) => ({ success: false, contentItems: [{ type: "inputText", text: config.redact(message) }] });
          if (!original || original.controller.signal.aborted || original.completed || params.threadId !== nativeId || typeof params.turnId !== "string" || (!review && params.namespace != null)) return denied("ANS refused unknown or stale native tool call");
          original.outputSeen = true; // G-5 降级闸：模型已发起原生工具调用＝请求面被接受（不可能再算「产出任何内容前」）。
          // Requests that precede the turn/start response wait for that response, keeping this state.
          const expectedTurn = await original.ready.promise;
          if (params.turnId !== expectedTurn || active !== original || original.controller.signal.aborted || original.completed) return denied("ANS refused unknown or stale native turn");
          const proxyName = typeof params.tool === "string" ? params.tool : "";
          const name = proxyName.startsWith("ans_") ? proxyName.slice(4) : "";
          const stopFeedback = (mismatch: boolean) => {
            if (active === original && !original.completed && !original.controller.signal.aborted) {
              if (mismatch) review?.conflict?.(original.ansId, String(params.callId ?? ""));
              quarantineForbidden(original, "Codex verifier feedback unavailable");
            }
            return denied("Codex verifier feedback unavailable");
          };
          if (review) {
            const id = typeof params.callId === "string" ? params.callId : "";
            const reject = (code: VerifierReviewRejectionCode) => {
              review.reject(original.ansId, id, name || proxyName, code, params.arguments);
              const feedback = review.rejectionMessage?.(original.ansId, id);
              if (review.feedbackRule === 1 && (!feedback || config.redact(feedback) !== feedback)) return stopFeedback(true);
              return denied(feedback ?? VERIFIER_REVIEW_REJECTION_MESSAGE);
            };
            if (requestContext?.signal.aborted) return reject("invalid-call");
            observeReviewResponse(original);
            if (original.controller.signal.aborted) return reject("unconfirmed-delivery");
            if (!id.trim()) return reject("invalid-call");
            if (params.namespace != null || !toolMap.has(name)) return reject("unavailable-tool");
            if (!params.arguments || typeof params.arguments !== "object" || Array.isArray(params.arguments)) return reject("invalid-arguments");
          }
          if (!toolMap.has(name) || typeof params.callId !== "string" || !params.callId.trim()) return denied("ANS refused an unregistered tool");
          // The v3 host owns replay validation across requests and sessions.
          if (!review && original.calls.has(params.callId)) return denied("ANS refused a repeated native tool call");
          original.calls.add(params.callId);
          const token = randomUUID();
          let callId = params.callId;
          if (!verifier) callId = `codex:${instanceId}:${original.ansId}:${params.turnId}:${params.callId}`;
          calls.set(token, { turn: original, name, callId });
          const cancelledUpstream = () => {
            if (original.controller.signal.aborted) return;
            original.failure = "Codex native tool request ended before the ANS handler completed";
            void stop(original, "failed").catch(error => { original.failure = config.redact(error); });
          };
          requestContext?.signal.addEventListener("abort", cancelledUpstream, { once: true });
          if (requestContext?.signal.aborted) cancelledUpstream();
          try {
            const result = await client!.callTool({ name, arguments: object(params.arguments ?? {}, "dynamic arguments"), _meta: { ansCallToken: token } }, undefined, { signal: original.controller.signal, timeout: 2147483647 });
            // 同轮附图：MCP image block → `{type:"inputImage",imageUrl:"data:<mime>;base64,<data>"}`
            // （0.162.1 只接受 data URL；图片字节绝不经过 redact、绝不落临时文件/远程 URL）。
            // 未知块/非法图片 ⇒ 整个动态响应 fail-closed（success:false + 诚实注记，不部分交付）。
            const mapped = mapCodexDynamicContent(result.content, config.redact, { includeImages: !result.isError });
            if (review?.feedbackRule === 1 && result.isError) {
              // Only the original mailbox response can be returned as a correctable rejection.
              const feedback = review.rejectionMessage?.(original.ansId, callId);
              const content = mapped.items[0];
              if (!feedback || mapped.invalid || mapped.items.length !== 1 || content?.type !== "inputText" ||
                  content.text !== feedback) return stopFeedback(true);
            }
            if (verifier && !result.isError) {
              const pending = pendingReplies.get(callId);
              const content = mapped.items[0];
              if (!pending || mapped.invalid || mapped.items.length !== 1 || content?.type !== "inputText" ||
                  content.text !== pending.message || active !== original || original.completed || original.controller.signal.aborted) {
                if (active === original && !original.completed && !original.controller.signal.aborted)
                  review?.conflict?.(original.ansId, callId);
                return denied("Codex verifier result unavailable");
              }
              pending.stage = "mapped";
            }
            if (mapped.invalid) return { success: false, contentItems: [{ type: "inputText", text: config.redact(CODEX_IMAGE_UNAVAILABLE_NOTE) }] };
            return { success: !result.isError, contentItems: mapped.items };
          } catch (error) { return review?.feedbackRule === 1 ? stopFeedback(false) : denied(original.recoveryAttempt ? "Codex tool failed" : error); }
          finally { calls.delete(token); requestContext?.signal.removeEventListener("abort", cancelledUpstream); }
        };
        // Preserve wire order even if a later local rejection needs no MCP round trip.
        let reviewed = Promise.resolve();
        const serveTool: typeof nativeToolHandler = (...args) => {
          if (active?.recoveryAttempt) {
            active.toolSeen = true;
            active.clearRequestTimer?.();
          }
          if (!review || args[0] !== "item/tool/call") return nativeToolHandler(...args);
          const turn = active;
          const result = reviewed.then(() => {
            if (!turn || turn !== active) throw new Error("Codex verifier request no longer belongs to the active turn");
            return nativeToolHandler(...args);
          });
          reviewed = result.then(() => {}, () => {});
          return result;
        };
        engine.onServerRequest(serveTool);
        const context = await composeContext(role);
        // G-4 V2：线程级恰等——白名单外显式 enabled=false 不变；白名单内 enabled=true（白名单空＝逐字现状）。
        const threadConfig: Record<string, unknown> = { ...safetyConfig(cwd, config.webSearch), mcp_servers: Object.fromEntries(allServers.map(name => [name, { enabled: allowedServers.has(name) }])) };
        if (verifier) {
          // thread/start replaces the features table, even with process overrides in effect.
          Object.assign(object(threadConfig.features),
            Object.fromEntries(verifierDisabledFeatures.map(name => [name, false])));
        }
        const threadParams = { model: config.model, modelProvider: provider, cwd, sandbox: "read-only", approvalPolicy: "never", approvalsReviewer: "user", config: threadConfig, developerInstructions: context.systemPrompt };
        let contextSource: RoleSession["contextSource"] = storage ? "fresh" : "in-memory";
        let contextWarning: string | undefined;
        // G-5 降级链与会话构造共用三段（同源，不第二份实现）：
        // · establishThread＝线程建立（resume→recovered→start 语义逐字沿旧内联实现）；
        // · subscribeNotifications＝通知面订阅（订阅点在目录复核之前——缩小「状态先于监听」丢失窗）；
        // · inspectCatalog＝目录级名字集恰等复核＋已 failed/cancelled 白名单条目降级行（去重单点）。
        const establishThread = async (connection: CodexRpcConnection, resumeSessionId: string | undefined): Promise<void> => {
          if (resumeSessionId !== undefined) {
            await storage?.validateNativeDirectory?.();
            let response: unknown;
            try { response = await connection.request("thread/resume", { ...threadParams, threadId: resumeSessionId, excludeTurns: true }); }
            catch (error) { contextWarning = `Codex native resume failed: ${config.redact(error)}`; contextSource = "recovered"; }
            if (response !== undefined) { nativeId = verifyThread(response); contextSource = "resumed"; }
          }
          if (!nativeId) nativeId = verifyThread(await connection.request("thread/start", { ...threadParams, ephemeral: !storage, dynamicTools: options.tools.map(tool => ({ type: "function", name: `ans_${tool.name}`, description: tool.description, inputSchema: tool.inputSchema })) }));
        };
        const subscribeNotifications = (connection: CodexRpcConnection): void => {
          unsubscribe = connection.onNotification((method, raw) => {
            if (engine !== connection) return;
            if (method === "mcpServer/startupStatus/updated") {
              if (active?.recoveryAttempt) return;
              // 会话级通知（无轮次身份）：白名单 server 启动失败/取消 ⇒ 降级行（去重单点；慢失败路径）。
              try {
                const status = object(raw ?? {}, "startup status");
                if (typeof status.name === "string" && allowedServers.has(status.name) && (status.status === "failed" || status.status === "cancelled")) {
                  reportMcpDegraded(status.name, status.status, status.error);
                }
              } catch { /* 坏通知不毁会话 */ }
              return;
            }
            const turn = active;
            if (!turn || turn.completed) return;
            let params: Record<string, unknown>;
            try { params = object(raw ?? {}, "notification"); } catch { return; }
            if (method === "ans/transportClosed") {
              quarantined = true; turn.failure = config.redact(params.message); turn.reason ??= "failed"; turn.done.resolve(turn.reason); return;
            }
            if (params.threadId !== nativeId) return;
            const notifyId = method === "turn/completed" ? object(params.turn, "completed native turn").id : params.turnId;
            const ready = turn.ready;
            void ready.promise.then(expected => {
              if (ready !== turn.ready || typeof notifyId !== "string" || notifyId !== expected || active !== turn || turn.completed) return;
              if (turn.recoveryAttempt && (method === "item/started" || method === "item/completed")) {
                const item = object(params.item);
                if (item.type !== "userMessage") {
                  turn.outputSeen = true;
                  if (item.type !== "agentMessage" && item.type !== "reasoning") turn.toolSeen = true;
                }
              }
              if (turn.recoveryAttempt && (method.startsWith("item/agentMessage/") || method.startsWith("item/reasoning/")))
                turn.outputSeen = true;
              if (turn.recoveryAttempt && turn.outputSeen && !turn.toolSeen && !turn.reason)
                watchRequest(turn, "idle");
              if ((turn.recoveryAttempt && turn.controller.signal.aborted || verifier && (turn.controller.signal.aborted || turn.reason)) && method !== "turn/completed") return;
              // One response may contain several tool calls. A usage boundary alone proves
              // nothing, wait for the next model output or a successful native turn end.
              if (verifier && method === "thread/tokenUsage/updated") {
                for (const reply of pendingReplies.values()) {
                  if (reply.stage === "echoed") reply.stage = "awaiting-model";
                }
              }
              if (verifier && (method === "item/started" || method === "item/completed")) {
                const item = object(params.item, "native verifier item");
                if (review && method === "item/completed" && item.type === "userMessage") {
                  const parts = item.content;
                  if (turn.reviewInput !== undefined || turn.reviewConfirmed || !Array.isArray(parts) || parts.length !== 1 ||
                      parts[0]?.type !== "text" || typeof parts[0].text !== "string") {
                    quarantineForbidden(turn, "Codex verifier user message changed");
                    return;
                  }
                  turn.reviewInput = parts[0].text;
                }
                if (review && method === "item/completed" && item.type === "agentMessage" && typeof item.text === "string")
                  observeReviewResponse(turn);
                if (["commandExecution", "fileChange", "mcpToolCall", "webSearch", "imageView", "imageGeneration", "collabAgentToolCall"].includes(String(item.type))) {
                  quarantineForbidden(turn, "Codex reported a forbidden native verifier tool");
                  return;
                }
                if (method === "item/completed" && item.type === "dynamicToolCall") {
                  const callId = String(item.id);
                  const pending = pendingReplies.get(callId);
                  if (!pending && item.success !== true) {
                    // A known denial may be echoed while the preceding lookup still awaits delivery.
                    if (review?.ackRule !== 1 || !pendingReplies.size || review.rejectionMessage?.(turn.ansId, callId)) return;
                  }
                  const content = item.contentItems;
                  if (pending?.stage !== "mapped" || typeof item.id !== "string" || item.namespace != null ||
                      item.tool !== "ans_" + pending.tool.name || item.status !== "completed" || item.success !== true ||
                      !Array.isArray(content) || content.length !== 1 || content[0]?.type !== "inputText" ||
                      content[0].text !== pending.message) {
                    review?.conflict?.(turn.ansId, callId);
                    quarantineForbidden(turn, "Codex verifier result was not confirmed");
                    return;
                  }
                  pending.stage = "echoed";
                }
                if (!review && method === "item/started" && ["agentMessage", "dynamicToolCall"].includes(String(item.type)))
                  confirmReplies(turn, false);
              }
              if (method === "item/completed") {
                const item = object(params.item, "native item");
                if (typeof item.id === "string") nativeTools.delete(item.id);
                if (item.type === "agentMessage") { turn.outputSeen = true; emit(turn, "message", String(item.text ?? ""), { text: item.text }); }
                // Server-side (gateway-executed) search: always mapped, never quarantined, never inferred as failure.
                if (item.type === "webSearch") {
                  turn.outputSeen = true;
                  turn.searchCalls += 1;
                  // 判断会话禁止网络/原生搜索（PM 评审 §6.1/A35）：网关仍报搜索＝原生能力泄漏，隔离该轮。
                  if (judgeMode) { quarantineForbidden(turn, "Codex reported a native web search in a read-only judge session; session quarantined"); return; }
                  const row = webSearchRow(item);
                  emit(turn, "message", row.summary, row.detail);
                }
                // G-4 V2 使用行（P0 探针字段全集；status/error/result 三态如实）：走核心投影单点
                // （native-result 事实），白名单调用＝已授予能力的执行事实——**不进隔离**（非越权信号）。
                if (item.type === "mcpToolCall") {
                  turn.outputSeen = true;
                  // 判断会话只消费注入的 judge 工具（`item/tool/call`）；外部 MCP 调用＝白名单/隔离被绕过，隔离该轮。
                  if (judgeMode) { quarantineForbidden(turn, "Codex reported a native MCP tool in a read-only judge session; session quarantined"); return; }
                  const name = mcpToolName(typeof item.server === "string" ? item.server : "", typeof item.tool === "string" ? item.tool : "");
                  const native = mcpToolCallNative(item);
                  const args = item.arguments !== null && typeof item.arguments === "object" && !Array.isArray(item.arguments) ? item.arguments as Record<string, unknown> : {};
                  const durationMs = typeof item.durationMs === "number" ? item.durationMs : undefined;
                  const text = native.content.flatMap(block => block.type === "text" ? [block.text] : []).join("\n");
                  const legacyText = native.isError ? native.errorText ?? name : text || name;
                  emitTool(turn, {
                    origin: "native-result", phase: "result", toolName: name,
                    ...(typeof item.id === "string" ? { toolCallId: item.id } : {}),
                    input: { rule: "none", args },
                    native: { isError: native.isError, content: native.content },
                    ...(native.isError && native.errorText !== undefined ? { error: { message: native.errorText } } : {}),
                    ...(durationMs !== undefined ? { durationMs } : {}),
                  }, native.isError ? "denied" : "accepted", legacyText.length > 1024 ? `${legacyText.slice(0, 1024)}…` : legacyText,
                    { toolName: name, native: true, ...(typeof item.status === "string" ? { status: item.status } : {}), ...(durationMs !== undefined ? { durationMs } : {}) });
                }
                // G-5 推理事实（A3 探针逐字：完成态 item `{type:"reasoning", summary:string[], content:string[]}`；
                // 增量帧不产行——完成态先行）：适配器只产事实（text/status/durationMs），呈现归核心投影单点。
                if (item.type === "reasoning") {
                  turn.outputSeen = true;
                  const summary = Array.isArray(item.summary) ? item.summary.filter((part): part is string => typeof part === "string") : [];
                  const content = Array.isArray(item.content) ? item.content.filter((part): part is string => typeof part === "string") : [];
                  // 平台给什么就是什么：正文本位优先；仅摘要时取摘要（v1 事实通道单一正文位——不合成、不发明）；
                  // 两者皆空＝平台省略正文（status:"omitted"，如实不假装）。
                  const text = content.length ? content.join("\n") : summary.join("\n");
                  const startedAt = typeof item.id === "string" ? turn.reasoningStarted.get(item.id) : undefined;
                  if (typeof item.id === "string") turn.reasoningStarted.delete(item.id);
                  const completedAt = typeof params.completedAtMs === "number" && Number.isFinite(params.completedAtMs) ? params.completedAtMs : undefined;
                  // durationMs 只取真实信号（item/started.startedAtMs → item/completed.completedAtMs）；无则不携带、绝不猜测。
                  const durationMs = startedAt !== undefined && completedAt !== undefined ? Math.max(0, completedAt - startedAt) : undefined;
                  emit(turn, "message", REASONING_EVENT_SUMMARY, { version: 1, source: "reasoning", reasoning: { text, status: text === "" ? "omitted" : "complete", ...(durationMs !== undefined ? { durationMs } : {}) } });
                }
                if (item.type === "commandExecution" || item.type === "fileChange") {
                  quarantineForbidden(turn, "Codex reported a forbidden native command/file tool; session quarantined");
                }
              } else if (method === "item/started") {
                // G-5：reasoning item 的真实起点（durationMs 信号面）；其余 item/started 不映射（沿既有先例）。
                const item = object(params.item, "native item");
                if (typeof item.id === "string" && ["mcpToolCall", "webSearch", "commandExecution"].includes(String(item.type))) nativeTools.set(item.id, { id: item.id, name: String(item.type), turnId: turn.ansId });
                if (["mcpToolCall", "webSearch", "dynamicToolCall", "agentMessage", "commandExecution", "fileChange"].includes(String(item.type))) turn.outputSeen = true;
                if (item.type === "reasoning") {
                  turn.outputSeen = true;
                  if (typeof item.id === "string" && typeof params.startedAtMs === "number" && Number.isFinite(params.startedAtMs)) turn.reasoningStarted.set(item.id, params.startedAtMs);
                }
              } else if (method === "item/reasoning/summaryPartAdded" || method === "item/reasoning/summaryTextDelta" || method === "item/reasoning/textDelta" || method === "item/agentMessage/delta") {
                // G-5 增量帧＝消费（「已产出内容」证据——降级闸依赖）但不产行：行由完成态 item 给（完成态先行）。
                turn.outputSeen = true;
              } else if (method === "turn/completed") {
                const completed = object(params.turn);
                if (turn.recoveryAttempt && Array.isArray(completed.items)) {
                  for (const item of completed.items) {
                    if (item?.type !== "userMessage") turn.outputSeen = true;
                    if (!["userMessage", "agentMessage", "reasoning"].includes(item?.type)) turn.toolSeen = true;
                  }
                }
                const outcome = turn.reason ?? (completed.status === "completed" ? "completed" : completed.status === "interrupted" ? "aborted" : "failed");
                if (verifier && outcome === "completed") {
                  if (completed.error || (review && (!turn.reviewConfirmed || pendingReplies.size)) ||
                      [...pendingReplies.values()].some(reply => reply.stage === "prepared" || reply.stage === "mapped")) {
                    quarantineForbidden(turn, "Codex verifier result completion missing");
                    return;
                  }
                  confirmReplies(turn, true);
                }
                turn.reason = outcome;
                if (completed.error) recordNativeFailure(turn, completed.error);
                turn.terminal.resolve();
                turn.terminalSeen = !turn.recoveryAttempt || completed.status === "failed" || completed.status === "interrupted" && turn.controller.signal.aborted
                  || completed.status === "completed" && outcome === "completed";
                turn.done.resolve(outcome);
              } else if ((review || turn.recoveryAttempt) && method === "error" && params.willRetry === true) {
                if (turn.recoveryAttempt) recordNativeFailure(turn, params.error);
                quarantineForbidden(turn, "Codex verifier transport cannot retry automatically");
              } else if (method === "error" && params.willRetry !== true) {
                turn.reason = "failed";
                recordNativeFailure(turn, params.error);
                turn.done.resolve("failed");
              }
            }).catch(error => { turn.failure = config.redact(error); turn.reason = "failed"; turn.done.resolve("failed"); });
          });
        };
        const inspectCatalog = async (connection: CodexRpcConnection): Promise<void> => {
          // P2 恰等（目录级）：catalog 名字集必须恰等于白名单名集（P0 探针修正——失败的白名单条目
          // 仍在 data（runtimeStatus:"failed"），「data 必须为空」判据不能沿用）；随后对已
          // failed/cancelled 的白名单条目如实降级一行（慢失败留给 startupStatus 通知路径，去重单点防双报）。
          const catalog = object(await connection.request("mcpServerStatus/list", { threadId: nativeId, detail: "toolsAndAuthOnly", limit: 100 }), "native MCP catalog");
          const catalogEntries = Array.isArray(catalog.data) ? catalog.data.map(entry => object(entry, "native MCP catalog entry")) : undefined;
          if (catalogEntries === undefined || catalog.nextCursor || catalogEntries.some(entry => typeof entry.name !== "string" || entry.name === "")) {
            throw new Error("Codex native MCP catalog does not match the installed whitelist");
          }
          const catalogNames = catalogEntries.map(entry => String(entry.name)).sort();
          if (catalogNames.length !== expectedEnabled.length || catalogNames.some((name, index) => name !== expectedEnabled[index])) {
            throw new Error("Codex native MCP catalog does not match the installed whitelist");
          }
          for (const entry of catalogEntries) {
            if (entry.runtimeStatus !== "failed" && entry.runtimeStatus !== "cancelled") continue;
            const name = String(entry.name);
            if (allowedServers.has(name)) reportMcpDegraded(name, entry.runtimeStatus, entry.toolsError);
          }
        };
        await establishThread(engine, previous?.nativeSessionId);
        subscribeNotifications(engine);
        await inspectCatalog(engine);
        const inspectNative = (extraReasons: readonly string[] = []): RuntimeNativeLifecycleFacts => {
          const observations = ownedEngines.map(connection => connection.inspectLifecycle?.());
          const current = engine?.inspectLifecycle?.();
          const reasons = [...observations.flatMap(fact => fact?.reasons ?? ["native-engine-observation-unavailable"]), ...extraReasons];
          if (installedServers.length) reasons.push("native-mcp-process-coverage-unavailable");
          if (runningTools.size) reasons.push("native-tool-handler-running");
          if (nativeTools.size) reasons.push("native-tool-not-terminal");
          const promptState = !lastTurn ? "not-started" : !lastTurn.completed ? "running"
            : lastTurn.terminalSeen || current?.transport.state === "closed" ? "settled" : "unknown";
          const complete = observations.length > 0 && observations.every(fact => fact?.processCoverage === "complete") && installedServers.length === 0;
          const quiet = promptState !== "running" && promptState !== "unknown" && runningTools.size === 0 && nativeTools.size === 0
            && complete && current?.transport.state === "closed" && reasons.length === 0;
          return { instanceId, roleId: role.id, runtime: "codex", ...(nativeId ? { nativeSessionId: nativeId } : {}),
            ...(lastTurn?.coreTurnId ? { coreTurnId: lastTurn.coreTurnId } : {}), ...(lastTurn?.nativeId ? { nativeTurnId: lastTurn.nativeId } : {}),
            status: quiet ? "quiescent" : reasons.length ? "unknown" : lifecycleStopping ? "stopping" : "running", promptState,
            observedAt: new Date().toISOString(), ...(settledAt ? { settledAt } : {}),
            transport: current?.transport ?? { kind: "unknown", state: "unknown" },
            activeTools: [...runningTools.values(), ...nativeTools.values()], processes: observations.flatMap(fact => fact?.processes ?? []), processCoverage: complete ? "complete" : "unknown", reasons };
        };
        const session: RoleSession = {
          runtime: "codex", roleId: role.id, get contextSource() { return contextSource; }, get nativeSessionId() { return nativeId; },
          ...(contextWarning ? { contextWarning } : {}),
          nativeLifecycle: {
            instanceId, inspect: inspectNative,
            async stopAndInspect(input, signal) {
              if (input.expectedInstanceId !== instanceId) throw new Error("Codex native instance mismatch");
              if (input.expectedCoreTurnId !== undefined && input.expectedCoreTurnId !== lastTurn?.coreTurnId) throw new Error("Codex native Core turn mismatch");
              if (signal?.aborted || !Number.isFinite(input.timeoutMs) || input.timeoutMs <= 0) return inspectNative([signal?.aborted ? "native-stop-observation-aborted" : "native-stop-invalid-timeout"]);
              lifecycleStopping = true; quarantined = true;
              const deadline = Date.now() + input.timeoutMs;
              const turn = active;
              if (turn) { turn.reason = "aborted"; turn.controller.abort(); turn.ready.resolve(""); }
              const work = (async () => {
                await Promise.all(ownedEngines.map(connection => connection.close()));
                if (turn) { turn.done.resolve("aborted"); await turn.rawSettled?.promise; }
                // This queue follows actual handlers, including handlers that ignored abort.
                await sequential;
                while (ownedEngines.some(connection => connection.inspectLifecycle?.().reasons.includes("native-rpc-handler-running")) && Date.now() < deadline) await new Promise<void>(resolve => setTimeout(resolve, 5));
              })();
              const reason = await observeNativeStop(work, input.timeoutMs, signal);
              lifecycleStopping = false;
              return inspectNative(reason ? [reason] : []);
            },
          },
          async prompt(text, promptOptions) {
            if (disposed || quarantined) throw new Error("Codex session is disposed or quarantined; create a new session");
            if (active) throw new Error("Codex session already has an active turn");
            const coreTurnId = options.currentTurnId();
            if (review?.rule === 3 && !coreTurnId?.trim()) throw new Error("Codex verifier requires a source turn");
            const turn: TurnState = { ansId: coreTurnId ?? randomUUID(), coreTurnId, rawSettled: deferred<void>(), controller: new AbortController(), ready: deferred<string>(), done: deferred<RuntimeTurnOutcome>(), terminal: deferred<void>(), completed: false, calls: new Set(), searchCalls: 0, outputSeen: false, reasoningStarted: new Map() };
            if (promptOptions?.recoveryEnabled) turn.recoveryAttempt = promptOptions.recoveryAttempt ?? 1;
            // Abort can resolve ready before turn/start so early tool requests fail closed.
            active = turn;
            lastTurn = turn; settledAt = undefined;
            promptCount += 1;
            if (!configurationShown && !turn.recoveryAttempt) {
              configurationShown = true;
              const summary = config.reasoningEffort === "off"
                ? "Codex 未覆盖思考等级：不表示关闭推理，实际推理强度未验证。"
                : config.reasoningEffort === undefined ? "本会话未覆盖 Codex 思考等级；服务端实际推理强度未验证。"
                  : `本会话向 Codex SDK 请求的思考等级：${config.reasoningEffort}；服务端实际采纳未验证。`;
              emit(turn, "message", summary, { source: "system", reasonCode: "reasoning-configuration", state: "configured" });
            }
            // 进展验收由宿主按组计时，其余整轮兜底缺省 1 小时。`promptTimeoutMs` 只看护到点检查。
            // 计时沿 InteractionGate 可暂停＝按有效运行时间计（确认卡等待不触发兜底）。文案与「到点检查」明确区分；
            // outcome 仍走既有 `timed_out` 枚举（契约不变），诊断由 failure 文本承载。
            const lastResortMs = options.turnLastResortMs ?? DEFAULT_TURN_LAST_RESORT_MS;
            const stopTimer = pausedDeadline(options.interactionGate, lastResortMs, () => {
              if (turn.completed || turn.stopping) return;
              turn.failure ??= `Codex 本轮运行超过最后兜底（${lastResortMs}ms），已中止以免无限挂起。`;
              void stop(turn, "timed_out").catch(error => { turn.failure = config.redact(error); });
            }, verifier, review);
            try {
              // A failed/cancelled E1 attempt changed process-level model metadata. Restore the
              // original catalog before the next request; an effort scalar alone is insufficient.
              if (restoreOriginalCatalog) await reconnectNative(turn, true);
              if (turn.controller.signal.aborted) return;
              await storage?.validateNativeDirectory?.();
              const input: Record<string, unknown>[] = [{ type: "text", text, text_elements: [] }];
              for (const [index, image] of (promptOptions?.images ?? []).entries()) {
                const extensions: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };
                const extension = extensions[image.mimeType];
                if (!extension) throw new Error("Codex unsupported image MIME type");
                const imagePath = path.join(workRoot, `${turn.ansId.replace(/[^A-Za-z0-9-]/g, "_")}-${index}.${extension}`);
                await writeFile(imagePath, Buffer.from(image.data, "base64"), { mode: 0o600 });
                input.push({ type: "localImage", path: imagePath });
              }
              if (turn.controller.signal.aborted) return;
              let attemptedEffort = confirmedEffort;
              await startNativeTurn(turn, input, attemptedEffort);
              if (!turn.outputSeen && !turn.reason) watchRequest(turn, "first-byte");
              let outcome = await turn.done.promise;
              turn.clearRequestTimer?.();
              if (turn.recoveryAttempt && outcome === "failed" && !turn.terminalSeen && !quarantined) {
                // An error notice is not a terminal. Accept only the matching turn/completed.
                await bounded(turn.terminal.promise, 750, "native turn completion");
              }
              const attempted = new Set<string | undefined>([attemptedEffort]);
              let compatibilityAttempted = false;
              while (!turn.recoveryAttempt && !review && outcome === "failed" && !compatibilityConfirmed && attemptedEffort !== undefined
                  && !turn.outputSeen && !turn.controller.signal.aborted && attempted.size <= 2) {
                const rejection = reasoningRejection(turn.failureFacts ?? turn.failure);
                if (!rejection) break;
                let candidate: string | undefined;
                if (rejection === "value") candidate = await catalogDefaultEffort();
                if (candidate === undefined || attempted.has(candidate)) {
                  candidate = undefined;
                  if (attempted.has(undefined)) break;
                  if (!storage && promptCount > 1) {
                    emit(turn, "message", "本会话无法在保留已有历史的同时重建默认请求；未重放当前任务。", { source: "system", reasonCode: "reasoning-compatibility", state: "unavailable" });
                    break;
                  }
                }
                // An error notification may precede the terminal turn notification. Never start
                // a second turn while the rejected native turn is still running.
                await bounded(turn.terminal.promise, options.constructTimeoutMs ?? 30000, "rejected native turn completion");
                if (turn.controller.signal.aborted || turn.outputSeen) break;
                attempted.add(candidate);
                compatibilityAttempted = true;
                emit(turn, "message", "接口拒绝了本次思考参数，正在按兼容方式继续；已保存设置不变。", { source: "system", reasonCode: "reasoning-compatibility", state: "trying" });
                if (candidate === undefined) await reconnectNative(turn, false, true);
                if (turn.controller.signal.aborted) break;
                attemptedEffort = candidate;
                await startNativeTurn(turn, input, attemptedEffort, true);
                outcome = await turn.done.promise;
              }
              if (outcome === "completed" && !turn.controller.signal.aborted && compatibilityAttempted) {
                confirmedEffort = attemptedEffort;
                compatibilityConfirmed = true;
                emit(turn, "message", "本会话已使用兼容请求完成，后续沿用该方式；已保存设置不变。", { source: "system", reasonCode: "reasoning-compatibility", state: "completed" });
              }
              if (turn.controller.signal.aborted) outcome = turn.reason ?? "aborted";
              if (outcome === "failed" || outcome === "timed_out") throw new Error(turn.failure ?? `Codex turn ${outcome}`);
            } catch (error) {
              turn.reason ??= "failed";
              turn.failure = turn.recoveryAttempt ? "Codex request failed" : config.redact(error);
              turn.controller.abort();
              turn.ready.resolve("");
              if (turn.reason !== "aborted") throw new Error(turn.failure);
            } finally {
              if (activeReasoningCatalog && !compatibilityConfirmed) restoreOriginalCatalog = true;
              stopTimer(); turn.clearRequestTimer?.(); turn.completed = true; turn.controller.abort(); turn.ready.resolve("");
              let modelFailure;
              if (turn.recoveryAttempt && turn.reason && turn.reason !== "completed") {
                let stopped = turn.terminalSeen === true && !quarantined && !turn.toolSeen && !turn.reviewConfirmed
                  && !pendingReplies.size && !calls.size && !nativeTools.size && !runningTools.size && !installedServers.length;
                // A failed native thread can already contain its input echo. Discard that entire
                // ephemeral process before advertising a reusable *empty* context to Core.
                if (!storage) {
                  unsubscribe?.();
                  try {
                    await turn.stopping;
                    await bounded(engine!.close(), 3000, "native recovery cleanup");
                    const lifecycle = engine!.inspectLifecycle?.();
                    if (lifecycle && (lifecycle.transport.state !== "closed" || lifecycle.processCoverage !== "complete" || lifecycle.reasons.length))
                      stopped = false;
                  } catch { stopped = false; }
                }
                const reusable = stopped && !hasHistory && !turn.outputSeen && !disposed && !!retryPolicy && turn.reason === "failed";
                restoreOriginalCatalog = reusable;
                if (!reusable) quarantined = true;
                modelFailure = { version: 1, attempts: 1, ...(turn.transportFailure ?? { category: "unknown" }),
                  ...(turn.firstFailureAt && { firstFailureAt: turn.firstFailureAt }),
                  stopped, contextReusable: reusable, replaySafe: reusable };
                diagnostics.record("request.recovery", { attempt: turn.recoveryAttempt, mode: modelFailure.category,
                  count: modelFailure.attempts, replayPlan: reusable ? "safe" : "unsafe" });
              } else hasHistory = true;
              pendingReplies.clear();
              emit(turn, "settled", `Codex turn ${turn.reason ?? "completed"}`, { outcome: turn.reason ?? "completed", ...(modelFailure ? { modelFailure } : turn.failure ? { error: turn.failure } : {}), ...(turn.searchCalls ? { searchCalls: turn.searchCalls } : {}) });
              if (active === turn) active = undefined;
              settledAt = new Date().toISOString(); turn.rawSettled?.resolve();
            }
          },
          events: queue.events,
          async abort() { if (active) await stop(active, "aborted"); },
          dispose() { return disposePromise ??= (async () => {
            disposed = true;
            let failure: unknown;
            try { if (active) await stop(active, "aborted"); } catch (error) { failure = error; }
            try { await cleanup(); } catch (error) {
              throw lastTurn?.recoveryAttempt ? new Error("Codex cleanup failed") : error;
            } finally { queue.end(); }
            if (failure) throw failure;
          })(); },
        };
        function recordNativeFailure(turn: TurnState, error: unknown) {
          if (!turn.recoveryAttempt) {
            turn.failureFacts = error;
            turn.failure = config.redact(object(error ?? {}).message ?? "Codex turn failed");
            return;
          }
          turn.firstFailureAt ??= Date.now();
          const fact = transportFailure(error);
          if (!turn.transportFailure || turn.transportFailure.category === "unknown") turn.transportFailure = fact;
          turn.failure = "Codex request failed";
        }
        function watchRequest(turn: TurnState, category: "first-byte" | "idle") {
          if (!turn.recoveryAttempt || turn.toolSeen || turn.controller.signal.aborted) return;
          turn.clearRequestTimer?.();
          const ms = category === "first-byte" ? options.requestFirstByteTimeoutMs : options.requestIdleTimeoutMs;
          turn.clearRequestTimer = pausedDeadline(options.interactionGate, ms ?? 0, () => {
            if (turn.completed || turn.reason) return;
            turn.firstFailureAt = Date.now();
            turn.transportFailure = { category };
            void stop(turn, "failed").catch(() => { quarantined = true; });
          });
        }
        async function stop(turn: TurnState, outcome: RuntimeTurnOutcome): Promise<void> {
          if (turn.completed) return;
          if (turn.stopping) return turn.stopping;
          turn.reason = outcome; turn.controller.abort();
          turn.stopping = (async () => {
            try {
              if (!turn.nativeId) {
                turn.ready.resolve("");
                quarantined = true;
                await bounded(engine!.close(), 750, "early abort cleanup");
                turn.done.resolve(outcome);
              } else {
                await bounded(Promise.all([engine!.request("turn/interrupt", { threadId: nativeId, turnId: turn.nativeId }), turn.done.promise]), 750, "turn interrupt");
              }
            } catch (error) {
              quarantined = true; turn.failure = config.redact(error); turn.done.resolve(outcome);
              await bounded(engine!.close(), 200, "interrupt cleanup");
              throw new Error(turn.failure);
            }
          })();
          return turn.stopping;
        }
        // Model metadata is read only after a precise effort rejection, from this CLI instance
        // (value-default selection or E1's field-removal candidate), never on the normal path.
        // Exact model identity and a declared default are required; no alias or guessed default.
        function catalogDefaultEffort(): Promise<string | undefined> {
          return defaultEffortPromise ??= (async () => {
            let cursor: string | undefined;
            const seen = new Set<string>();
            try {
              do {
                const page = object(await engine!.request("model/list", { includeHidden: true, limit: 100, ...(cursor ? { cursor } : {}) }), "model catalog");
                if (!Array.isArray(page.data)) return undefined;
                for (const value of page.data) {
                  const model = object(value, "catalog model");
                  if (model.model !== config.model) continue;
                  const effort = model.defaultReasoningEffort;
                  return typeof effort === "string" && /^[a-z]{1,16}$/.test(effort)
                    && Array.isArray(model.supportedReasoningEfforts)
                    && model.supportedReasoningEfforts.some(option => object(option).reasoningEffort === effort) ? effort : undefined;
                }
                cursor = typeof page.nextCursor === "string" && page.nextCursor ? page.nextCursor : undefined;
                if (cursor && seen.has(cursor)) return undefined;
                if (cursor) seen.add(cursor);
              } while (cursor && seen.size < 10);
            } catch { /* Missing/unavailable directory is not a guessed model capability. */ }
            return undefined;
          })();
        }
        async function startNativeTurn(turn: TurnState, input: readonly Record<string, unknown>[], effort: string | undefined, retry = false): Promise<void> {
          turn.reviewInput = undefined;
          turn.reason = undefined; turn.failure = undefined; turn.failureFacts = undefined;
          turn.nativeId = undefined;
          // The first ready promise may already be captured by an early native tool request.
          // Keep its identity until it resolves; only a completed/rejected attempt is rearmed.
          if (retry) { turn.ready = deferred<string>(); turn.done = deferred<RuntimeTurnOutcome>(); turn.terminal = deferred<void>(); }
          const started = object(await engine!.request("turn/start", { threadId: nativeId, input, approvalPolicy: "never", approvalsReviewer: "user", sandboxPolicy: { type: "readOnly", networkAccess: false }, model: config.model, ...(effort !== undefined ? { effort } : {}) }), "turn/start");
          const id = object(started.turn, "native turn").id;
          if (typeof id !== "string" || !id) throw new Error("Codex native turn has no ID");
          turn.nativeId = id; turn.ready.resolve(id);
          if (turn.controller.signal.aborted) await stop(turn, turn.reason ?? "aborted");
        }
        async function reconnectNative(turn: TurnState, originalStrategy: boolean, effortRejected = false): Promise<void> {
          const needsCatalog = !originalStrategy && effortRejected && !options.cliPath && await catalogDefaultEffort() !== undefined;
          if (turn.controller.signal.aborted) return;
          const resumableThreadId = storage ? nativeId : undefined;
          const previousCatalog = activeReasoningCatalog;
          let replacement: TemporaryReasoningCatalog | undefined;
          turn.nativeId = undefined;
          nativeId = "";
          unsubscribe?.();
          try {
            await engine!.close();
            if (turn.controller.signal.aborted) return;
            // This replaces the existing absent-effort candidate; it is not a third retry.
            // Custom CLI paths are not asserted to share the installed package's metadata format.
            if (needsCatalog) {
              replacement = await prepareReasoningCatalog(workRoot, config.model);
            }
            if (turn.controller.signal.aborted) {
              if (replacement) await rm(replacement.directory, { recursive: true, force: true });
              return;
            }
            const reconnected = await connect(foreignServers, originalStrategy, replacement);
            engine = reconnected.connected;
            activeReasoningCatalog = replacement;
            engine.onServerRequest(serveTool);
            subscribeNotifications(engine);
            if (turn.controller.signal.aborted) {
              quarantined = true;
              await engine.close();
              if (replacement) await rm(replacement.directory, { recursive: true, force: true });
              activeReasoningCatalog = undefined;
              return;
            }
            await establishThread(engine, resumableThreadId);
            await inspectCatalog(engine);
            if (previousCatalog) await rm(previousCatalog.directory, { recursive: true, force: true });
            restoreOriginalCatalog = false;
          } catch (error) {
            // No next turn may reuse an engine whose reconstruction was not confirmed.
            quarantined = true;
            await engine?.close().catch(() => {});
            if (replacement) await rm(replacement.directory, { recursive: true, force: true });
            if (previousCatalog) await rm(previousCatalog.directory, { recursive: true, force: true });
            activeReasoningCatalog = undefined;
            throw error;
          }
        }
        return session;
      } catch (error) {
        try { await cleanup(); } catch (cleanupError) { throw new Error(`${config.redact(error)}; cleanup: ${config.redact(cleanupError)}`); }
        throw new Error(config.redact(error));
      }
    },
  };
}
