// test/桌面应用/operator-channel.test.ts
// 桌面窗口：操作者确认通道 (a) 的逻辑与 fail-closed 单测 + arm 接缝（不真弹窗、无 electron）。
//
// 设计依据：§7.3（(a) 是第三闸、兜底，只有当 (b) 拿不准/不可用时才叫人）、§7.4（落点 app/ 对话框）、
// §7.5（fail-closed 三条：拒绝 / 超时 / 不可用）、§7.6（审计 by/branch 归编排）。
//
// 契约（**单一来源 = §4 冻结契约家**）：入参 `OperatorPrompt`、出参 `OperatorOutcome`——T22 起从
// `src/provider/pi/session.ts` **只读导入**（不再逐字镜像；§6 通路已开，详见 app/desktop/operator-channel.ts 顶部）。
//
// 关键纪律：本通道**不做任何命令判定**——命令原文字节级如实呈现、取人选择、不确定即给非放行结论；
// 真正的「恰好 allow:true 才 spawn」在 Pi 适配器的 execute（不在本角色）。故此处用**可注入替身**验证逻辑，
// **绝不真弹窗**（Windows 上无真实用户点击会挂死——e2e/单测一律不碰真实 dialog）。

import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { ShellGate, RuntimeAdapter, SessionEvent, OperatorPrompt, OperatorChannelFn, WriteGate } from "../../src/provider/pi/session.ts";
import type { ProjectListing } from "../../src/service/role/resolve-role.ts";
import { listProject } from "../../src/service/role/resolve-role.ts";
import { buildProjectConfig } from "../../app/desktop/project.ts";
import { SessionManager } from "../../app/desktop/session.ts";
import { openRoleSession, type RoleSessionHandle } from "../../src/pipeline/orchestration/run-role.ts";
import { configureDiagnostics, flushDiagnostics, disposeDiagnostics } from "../../src/common/shared/diagnostics.ts";
import {
  approvalRoleDisplayName,
  buildDesktopShellArming,
  buildShellConfirmRequest,
  createDesktopOperatorChannel,
  createShellConfirmPresenter,
  DEFAULT_OPERATOR_CONFIRM_TIMEOUT_MS,
  DEFAULT_SHELL_JUDGE_CHANNEL_TIMEOUT_MS,
  SHELL_JUDGE_TIMEOUT_ENV,
  resolveShellJudgeChannelTimeoutMs,
  describeShellCommand,
  DESKTOP_SHELL_GATE_ARMED,
  parseSuApprovalTier,
  plainReasonFor,
  shellIntentSummary,
  type DesktopOperatorMetadata,
  type OperatorPresenter,
  type ShellConfirmRequest,
  type ShellJudgeAuditWithManual,
  type ShellJudgeResultPayload,
} from "../../app/desktop/operator-channel.ts";
import type { AcceptanceEnvironmentReviewScope, AcceptanceWorkspaceReviewScope, ShellJudgeFn, ShellJudgeOutcome, ShellJudgeRequest } from "../../src/model/runtime.ts";
// G-2/W5（2026-10-16 客户批准）：恢复确认卡呈现端（与 shell 卡共享 `confirm-card.ts` 通用件——本组钉住
// **恰 allow:true 才为真、等待不设限（裁定 4）、关窗/中止=未获执行** 的卡侧语义；执行桥在 dispatch-delivery 组）。
import { createRecoveryConfirmPresenter } from "../../app/desktop/recovery-channel.ts";
import { readSessionSource } from "./session-source.ts";

/** 造一个请求（`OperatorPrompt`）——命令原文含 shell 元字符（本执行模型下只是普通参数，但人仍应逐字看到）。 */
function req(command: string, argv: string[], cwd = "D:/proj", reason?: string): OperatorPrompt {
  return reason === undefined
    ? { command, argv, cwd, toolCallId: "call-1" }
    : { command, argv, cwd, toolCallId: "call-1", reason };
}

// ————————————————— §7.4/判据：命令原文字节级如实展示 —————————————————

test("describeShellCommand：命令原文逐字呈现（不加工、不截断），argv 逐项、cwd 原样", () => {
  const raw = "git status ; echo hi > out.txt $(rm -rf /)";
  const d = describeShellCommand(req(raw, ["git", "status", "a b", 'q"x']));
  assert.equal(d.command, raw, "命令原文须逐字一致");
  assert.deepEqual(d.argv, ["git", "status", "a b", 'q"x'], "argv 逐项保留（含空格/引号的项）");
  // argv 逐行 JSON 转义显示，便于无歧义核对。
  assert.equal(d.argvLines[2], '[2] "a b"', "含空格项应 JSON 转义显示");
  assert.equal(d.cwd, "D:/proj");
  // 提示正文必须含**逐字**命令原文（避免「糊里糊涂点确定」）。
  assert.ok(d.text.includes(raw), "提示正文须内嵌命令原文");
  assert.ok(d.text.includes("逐字"), "提示应明示「逐字核对」");
  assert.ok(d.text.includes("工作目录 cwd"), "提示应含 cwd 段");
  assert.ok(d.text.includes("不会执行"), "提示应说明拒绝=不执行");
  assert.equal(d.reason, undefined, "无 reason 时不展示升级原因");
});

test("describeShellCommand：reason 有值时被展示（(b) 为何交人确认）", () => {
  const raw = "npm run build";
  const d = describeShellCommand(req(raw, ["npm", "run", "build"], "D:/proj", "pm 拿不准，交操作者"));
  assert.equal(d.reason, "pm 拿不准，交操作者", "reason 应如实带出");
  assert.ok(d.text.includes("升级原因"), "提示应含「升级原因」段");
  assert.ok(d.text.includes("pm 拿不准，交操作者"), "提示正文须内嵌 reason 原文");
});

test("describeShellCommand：对不可信输入稳健（argv 含非字符串项被过滤，缺字段不炸）", () => {
  const d = describeShellCommand({
    command: "ls",
    argv: ["ls", 42, null, undefined, "-la"] as unknown as string[],
    cwd: "",
    toolCallId: "",
  });
  assert.deepEqual(d.argv, ["ls", "-la"], "非字符串项应被过滤");
  assert.equal(d.cwd, "");
});

// ————————————————— 放行 / 拒绝（出参 = OperatorOutcome） —————————————————

test("操作者放行：presenter 返回 allow → {outcome:'allow', operatorId}，且 presenter 收到原文", async () => {
  let got: { prompt: OperatorPrompt; text: string } | undefined;
  const presenter: OperatorPresenter = {
    async present(prompt, display) {
      got = { prompt, text: display.text };
      return { allow: true };
    },
  };
  const ch = createDesktopOperatorChannel({ presenter, operatorId: "alice" });
  const res = await ch(req("npm test", ["npm", "test"]));
  assert.deepEqual(res, { outcome: "allow", operatorId: "alice" });
  assert.ok(got, "presenter 应被调用（人看到原文才点到放行）");
  assert.equal(got!.prompt.command, "npm test", "presenter 收到的命令原文须一致");
  assert.ok(got!.text.includes("npm test"));
});

test("操作者拒绝：presenter 返回 deny → {outcome:'deny', operatorId}，reason 可读", async () => {
  const presenter: OperatorPresenter = { async present() { return { allow: false }; } };
  const ch = createDesktopOperatorChannel({ presenter, operatorId: "bob" });
  const res = await ch(req("rm -rf x", ["rm", "-rf", "x"]));
  assert.equal(res.outcome, "deny");
  assert.equal((res as { operatorId?: string }).operatorId, "bob");
  assert.match((res as { reason: string }).reason, /拒绝/);
});

test("拒绝带上 note（如操作者附言）时如实带出为 reason", async () => {
  const presenter: OperatorPresenter = { async present() { return { allow: false, note: "疑似危险，先别跑" }; } };
  const ch = createDesktopOperatorChannel({ presenter, operatorId: "bob" });
  const res = await ch(req("x", ["x"]));
  assert.equal(res.outcome, "deny");
  assert.equal((res as { reason: string }).reason, "疑似危险，先别跑");
});

test("仅 outcome:'allow' 放行：presenter 返回非布尔/false → 一律 deny（绝不默认放行）", async () => {
  const ch = createDesktopOperatorChannel({
    presenter: { async present() { return { allow: 1 as unknown as boolean }; } },
    operatorId: "z",
  });
  const res = await ch(req("ls", ["ls"]));
  assert.equal(res.outcome, "deny", "allow 字段非 true（非布尔）必须拒绝");
});

// ————————————————— fail-closed 三条（§7.5）：拒绝 / 超时 / 不可用 —————————————————

test("fail-closed·不可用：presenter 抛错 → unavailable（编排据此拒绝）", async () => {
  const presenter: OperatorPresenter = { async present() { throw new Error("窗口已关"); } };
  const ch = createDesktopOperatorChannel({ presenter, operatorId: "carol" });
  const res = await ch(req("ls", ["ls"]));
  assert.equal(res.outcome, "unavailable", "通道抛错必须给非放行结论，绝不默认放行");
  assert.match((res as { reason: string }).reason, /不可用/);
});

test("fail-closed·未配置：无 presenter → unavailable（能力缺席即 fail-closed）", async () => {
  const ch = createDesktopOperatorChannel({ operatorId: "dave" });
  const res = await ch(req("ls", ["ls"]));
  assert.equal(res.outcome, "unavailable");
  assert.match((res as { reason: string }).reason, /未配置/);
});

test("fail-closed·超时：presenter 不返回 → 超时即 unavailable（编排据此拒绝）", async () => {
  const presenter: OperatorPresenter = { present() { return new Promise<{ allow: boolean }>(() => {}); } };
  const ch = createDesktopOperatorChannel({ presenter, operatorId: "erin", timeoutMs: 20 });
  const res = await ch(req("node -e 1", ["node", "-e", "1"]));
  assert.equal(res.outcome, "unavailable", "确认超时 = 非放行（绝不默认放行）");
  assert.match((res as { reason: string }).reason, /超时/);
});

test("超时 env 可覆盖（非法值回退默认，不炸）", async () => {
  // 非数字 → 回退默认（不因坏 env 而改变 fail-closed 行为）。
  const presenter: OperatorPresenter = { async present() { return { allow: true }; } };
  const ch = createDesktopOperatorChannel({
    presenter,
    operatorId: "e",
    env: { ANS_DESKTOP_OPERATOR_CONFIRM_TIMEOUT_MS: "not-a-number" },
  });
  assert.equal((await ch(req("ls", ["ls"]))).outcome, "allow");
});

// ————————————————— arm 决策（I-1，2026-10-12 客户裁定） —————————————————

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(HERE, "..", "..", "app");

/** **真实可解析的夹具项目根**（CI runner 没有 `/proj`）：宿主库存登记以 native realpath 规范化根，
 *  不可解析即 fail-closed（`git-host-project-root-unresolvable`）⇒ 会话开不起来。文件级共用一根，
 *  `after` 统一清理（用例失败也清理）。 */
const FIXTURE_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "ans-operator-channel-project-"));
const createdManagers: SessionManager[] = [];
after(async () => {
  for (const mgr of createdManagers) {
    try { if (mgr.isOpen()) await stopBounded(mgr); } catch { /* 清理不掩盖用例失败 */ }
  }
  fs.rmSync(FIXTURE_ROOT, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
});

/** 有界 stop：清理路径不因产品 stop 悬挂而拖死文件子进程（CI 未设 --test-timeout）。 */
async function stopBounded(mgr: SessionManager, scope?: Parameters<SessionManager["stop"]>[0], ms = 5_000): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => { timer = setTimeout(resolve, ms); (timer as { unref?: () => void }).unref?.(); });
  try { await Promise.race([Promise.resolve(scope === undefined ? mgr.stop() : mgr.stop(scope)).catch(() => {}), timeout]); }
  finally { if (timer !== undefined) clearTimeout(timer); }
}

/** 夹具 open：真实可解析根 ⇒ 必须 ok；开不起来立即暴露为清晰失败（不放宽原断言）。 */
async function openOk(mgr: SessionManager, input: Parameters<SessionManager["open"]>[0]): Promise<void> {
  const opened = await mgr.open(input);
  assert.equal(opened.ok, true, "夹具项目根须真实可解析（CI runner 无 /proj）");
  if (!createdManagers.includes(mgr)) createdManagers.push(mgr);
}

test("arm 决策（I-1 + 补丁）：DESKTOP_SHELL_GATE_ARMED === true——(c) 实件与 (a) 通道**同处接线**（两件同备才 arm）", () => {
  assert.equal(
    DESKTOP_SHELL_GATE_ARMED,
    true,
    "客户已裁定 arm（2026-10-12：「现在开放 shell，然后 shell 需要 su 审核一下。如果 su 觉得危险可以让客户决定」）"
  );
  // 源码钉子：main 按 arm 开关构造 **(c) 实件**（buildDesktopShellArming）+ **(a) 通道**；
  // **两件同备才 arm**——(c) 构造/加载失败 ⇒ 连 (a) 也不注入（run_shell 不注册，fail-closed）。
  const mainSrc = fs.readFileSync(path.join(APP_DIR, "main.ts"), "utf8");
  assert.ok(
    /DESKTOP_SHELL_GATE_ARMED \? buildDesktopShellArming\(\) : undefined/.test(mainSrc),
    "main.ts 应按 arm 开关构造 (c) 实件（未 arm ⇒ undefined，等同不注入）"
  );
  assert.ok(
    /shellArming !== undefined\s*\? buildDesktopOperatorChannel\(shellConfirm\.presenter(?:,\s*\{[\s\S]*?\})?\)\s*:\s*undefined/.test(mainSrc),
    "main.ts：(c) 实件缺失 ⇒ (a) 通道也不构造（两件同备才 arm——绝不半装；M-1 起 presenter 为应用内卡）"
  );
  assert.ok(mainSrc.includes("shellArming,") && mainSrc.includes("shellOperatorChannel,"), "main.ts 应把两件都注入 Interface");
  const ifaceSrc = fs.readFileSync(path.join(APP_DIR, "desktop", "interface.ts"), "utf8");
  assert.ok(ifaceSrc.includes("shellOperatorChannel: deps.shellOperatorChannel"), "Interface 应把 (a) 通道透传给会话管理器");
  assert.ok(ifaceSrc.includes("shellArming: deps.shellArming"), "Interface 应把 (c) 实件透传给会话管理器");
  const sessSrc = readSessionSource();
  assert.ok(
    /if \(this\.deps\.shellOperatorChannel\) \{/.test(sessSrc),
    "session.ts：**(a) 通道对 su 也构造**（2026-10-17 审批档；不再有 role.builtIn 条件）"
  );
  assert.ok(
    /role\.builtIn === true \? undefined : this\.deps\.shellArming/.test(sessSrc),
    "session.ts：(c) 实件仍只给项目角色三层链（su 不自审）"
  );
  // ——— 内置治理角色审批档（客户裁定 2026-10-17；2026-10-19 新规则扩至全部内置治理角色）———
  assert.ok(
    /const shellOperatorOnly =\s*role\.builtIn === true && this\.deps\.shellArming && shellOperatorChannel/.test(sessSrc),
    "session.ts：审批档 = 全部内置治理角色（role.builtIn === true）&& (c) 实件 && (a) 通道（缺件不 arm，fail-closed）"
  );
  assert.ok(
    /\.\.\.\(shellOperatorOnly \? \{ shellOperatorOnly: durable && \(req\.roleId === "convener" \|\| revisionTask\) \? \{[\s\S]*?writeGuard:[\s\S]*?\} : shellOperatorOnly \} : \{\}\)/.test(sessSrc),
    "session.ts：`shellOperatorOnly` 经 openRoleSession 透传"
  );
  // 2026-10-19：内置治理角色（尤其 Convener）不再走只读档——桌面既不构造也不注入 `shellReadonly`
  // （两档并存会被编排互斥拒绝；只读档只剩其他调用方的类型兼容面）。
  assert.ok(
    !/const shellReadonly =/.test(sessSrc),
    "session.ts：不再构造只读档（全部内置治理角色统一审批档——convener 也不例外）"
  );
  assert.ok(
    !/\.\.\.\(shellReadonly \? \{ shellReadonly \} : \{\}\)/.test(sessSrc),
    "session.ts：不再透传 shellReadonly（内置治理角色统一走 shellOperatorOnly）"
  );
  assert.ok(
    /import type \{ AssembleOperatorShellGateOptions, AssembleReadonlyShellGateOptions, RoutineShellPolicy \} from "\.\.\/\.\.\/src\/pipeline\/orchestration\/shell-arming\.ts"/.test(sessSrc),
    "session.ts：审批档/只读档装配选项形状**只读导入自编排**（单一来源；不另立第二形状）"
  );
  assert.ok(
    ifaceSrc.includes('shellOperatorOnly?: Omit<AssembleOperatorShellGateOptions, "project">'),
    "Interface：审批档透传面镜像**同一形状**（`Omit<AssembleOperatorShellGateOptions, \"project\">`）"
  );
  assert.ok(
    ifaceSrc.includes('shellReadonly?: Omit<AssembleReadonlyShellGateOptions, "project">'),
    "Interface：旧只读档类型保留兼容（桌面不再注入）"
  );
  // 编排消费点只读核查：给出即 arm（**不带 `!suppressHandback` 前缀**——su 会话恒 suppressHandback=true，
  // 带上该前缀 su 永远 arm 不上；只读档分支由 `shellReadonly !== undefined` 单独判）。
  const runRoleSrc = fs.readFileSync(path.resolve(APP_DIR, "..", "src", "pipeline", "orchestration", "run-role.ts"), "utf8");
  assert.ok(
    /if \(input\.shellReadonly !== undefined\) \{/.test(runRoleSrc),
    "run-role：只读档 arm 判据 = 「给出即 arm」（不带 suppressHandback 前缀——su 恒为 true）"
  );
});

test("I-1 补丁：(c) 实件构造——只读导入的两件**引用同一性**（classifyShell 同一函数引用；rules 原样透传）；失败 ⇒ 不 arm", async () => {
  const { classifyShell, defaultShellRules } = await import("../../src/service/gate/shell-rules.ts");
  const arming = buildDesktopShellArming();
  assert.ok(arming, "实件可构造（生产路径）时不应返回 undefined");
  assert.equal(arming.classifyShell, classifyShell, "classifyShell 应是门禁引擎实件的**同一函数引用**（不复制实现、不另立第二份规则集）");
  assert.deepEqual(arming.rules, defaultShellRules(), "rules 应是默认规则集本体（defaultShellRules 的数据）");
  // 桩件（**不真跑命令**）：加载器返回什么就原样带什么（引用同一性——装配面不加工）。
  const sentinel = { version: "桩件-勿跑" };
  const stubbed = buildDesktopShellArming((() => sentinel) as unknown as () => ReturnType<typeof defaultShellRules>);
  assert.equal(stubbed && stubbed.rules, sentinel, "rules 应原样透传加载器结果（引用同一性）");
  // 失败路径：加载抛错 ⇒ undefined = 不 arm（main.ts 据此连 (a) 通道也不注入——run_shell 不注册）。
  const failed = buildDesktopShellArming(() => {
    throw new Error("桩件：规则集加载失败");
  });
  assert.equal(failed, undefined, "构造/加载失败 ⇒ 不 arm（能力缺席即 fail-closed）");
});

test("I-1 补丁（**真正接通**核查）：真实 openRoleSession + 真实装配——(c) 实件在场时能力面产出 ShellGate（Pi 适配器 run_shell 注册条件成立）", async () => {
  const REPO_ROOT = path.resolve(HERE, "..", "..");
  const listing = await listProject(REPO_ROOT);
  assert.ok(listing.roles.some((r) => r.roleId === "桌面窗口"), "本仓库应有「桌面窗口」角色（集成核查用真实枚举）");
  const captured: (Record<string, unknown> | undefined)[] = [];
  const mgr = new SessionManager({
    openRoleSession, // **真实**编排入口：装配真跑（不发模型请求、不执行任何命令——闸只在被调用时才判定）
    createPiAdapterFactory: () => (gate: WriteGate, capabilities?: unknown) => {
      captured.push(capabilities as Record<string, unknown> | undefined);
      return {
        async composeContext() {
          return { systemPrompt: "测试替身：不触网" };
        },
        async bindRole() {
          return {
            async prompt(): Promise<void> {},
            events(): AsyncIterable<SessionEvent> {
              return {
                [Symbol.asyncIterator]() {
                  return { async next() { return { value: undefined as unknown as SessionEvent, done: true }; } };
                },
              };
            },
            async dispose(): Promise<void> {},
          };
        },
      } as unknown as RuntimeAdapter;
    },
    createDemoAdapter: () => {
      throw new Error("本用例不应构造 demo 适配器");
    },
    buildProjectConfig,
    getListing: (root) => (root === listing.projectRoot ? listing : undefined),
    emitEvent: () => {},
    // arm 两件同备（与 main.ts 生产形态同款）：(a) 通道（桩件，绝不真弹窗）+ (c) 实件（真件）。
    shellOperatorChannel: async () => ({ outcome: "deny", operatorId: "test", reason: "替身拒绝" }),
    shellArming: buildDesktopShellArming(),
  });
  createdManagers.push(mgr);
  const r = await mgr.open({ projectRoot: listing.projectRoot, roleId: "桌面窗口", runtime: "pi" });
  assert.equal(r.ok, true, "会话应能开启（真实装配在此路径不触网）");
  assert.ok(
    captured.length >= 1 && captured[0]?.shellGate !== undefined,
    "**(c) 接通证据**：真实装配把 ShellGate 放进能力面——run-role 把 `capabilities.shellGate` 交给 Pi 适配器工厂，run_shell 注册条件成立（「是否真正接通：是」的依据）"
  );
  await stopBounded(mgr);
  // 消费点的**只读核查**（读源码断言编排确实消费该字段；不复制实现；字段名以落定契约为准）。
  const runRoleSrc = fs.readFileSync(path.resolve(APP_DIR, "..", "src", "pipeline", "orchestration", "run-role.ts"), "utf8");
  // v2.0.0 B4.1（任务级 Git 分类）：shellArming 先经 `projectShellArming` 包装（未注入 taskGit 时原样透传），
  // 装配时展开同一份对象——源钉随之更新；行为断言（下条 capabilities?.shellGate 优先）未放宽。
  assert.ok(/\.\.\.\(projectShellArming \?\? \{\}\)/.test(runRoleSrc), "run-role 应把 projectShellArming 展开进 assembleProjectShellGate 选项");
  assert.ok(
    runRoleSrc.includes("capabilities?.shellGate ?? shellGate"),
    "Pi 适配器工厂应优先吃能力面的 shellGate（装配产物优先于历史接缝）"
  );
});

test("su 审批档（**真正接通**核查）：真实 openRoleSession + 真实装配——ls 免审批直放 / 显式越界写被写区守卫拒绝 / risky 网络命令出卡经客户批准或拒绝", async () => {
  // 客户裁定 2026-10-17「只读的免审批，其他的要客户审批」＋「deny 也走客户审批」的**桌面侧端到端核查**：
  // SessionManager（内置治理角色判据）→ 真实 `openRoleSession`（`shellOperatorOnly` arm）→ 真实
  // `assembleOperatorShellGate` + 真实 (c) 实件（`buildDesktopShellArming`）⇒ 能力面 `capabilities.shellGate`
  // 产出：ls 命中白名单 ⇒ 0 卡直放；rm（risky）⇒ 出 1 卡，客户批准 ⇒ 执行、客户拒绝 ⇒ 拒绝。
  // **全程不触网、不真跑命令**（只做闸判定）；项目落在系统临时目录（审计若落盘也只在临时目录，**绝不碰仓库**）。
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ans-desktop-su-readonly-"));
  try {
    // 临时项目 fixture：治理边界文档（= X 的边界文件，含 docs/audit/ 条件目录——只读档的审计边界经它解析）
    // + su（内置治理角色）+ X（项目角色；本用例不点它，只为枚举真实形态）。
    const xDir = path.join(root, "角色卡", "X");
    fs.mkdirSync(xDir, { recursive: true });
    fs.writeFileSync(path.join(xDir, "role-card.md"), "# 角色 X\n");
    fs.writeFileSync(
      path.join(xDir, "boundary.yaml"),
      [
        "role: X",
        "entries:",
        "  - kind: file",
        "    path: src/x.ts",
        "    purpose: 测试条目",
        "  - kind: conditional-directory",
        "    path: docs/audit/",
        "    condition: shell-gate",
        "    root: project",
        "    purpose: shell 闸审计留痕",
        "",
      ].join("\n")
    );
    const listing: ProjectListing = {
      projectRoot: root,
      roles: [
        {
          roleId: "su",
          cardPath: "",
          boundaryPath: "",
          cardText: "su",
          boundary: { entries: [], boundarySource: "<built-in>", acceptance: { accepted: false, source: "" } },
          builtIn: true,
        },
        {
          roleId: "X",
          cardPath: "角色卡/X/role-card.md",
          boundaryPath: "角色卡/X/boundary.yaml",
          cardText: "# 角色 X",
          boundary: {
            entries: [{ root: "project", path: "src/x.ts", kind: "file", purpose: "测试条目" }],
            boundarySource: "角色卡/X/boundary.yaml",
            acceptance: { accepted: true, source: "test:fixture" },
          },
        },
      ],
      warnings: [],
      hasRoles: true,
      primaryRoleId: "su",
    };
    // 载入器桩件：直给「治理边界覆盖」已接受态（su 的边界 = 治理边界文档——与真实 `.ans` 生效形态同构）。
    const loader = async () => {
      const acceptance = { accepted: true, source: "test:fixture（只读档核查用）" };
      const project = buildProjectConfig(listing, acceptance, undefined, "角色卡/X/boundary.yaml");
      return {
        project,
        source: { kind: "builtin-fallback" as const, path: "", acceptance, pinPaths: [] },
      };
    };
    const captured: (Record<string, unknown> | undefined)[] = [];
    // (a) 通道桩件：记录每次审批请求；outcome 可由用例切换（批准 → 执行、拒绝 → 不执行）。
    const prompts: OperatorPrompt[] = [];
    let outcome: "allow" | "deny" = "allow";
    const operatorChannel: OperatorChannelFn = async (prompt) => {
      prompts.push(prompt);
      return outcome === "allow"
        ? { outcome: "allow", operatorId: "test" }
        : { outcome: "deny", operatorId: "test", reason: "客户拒绝" };
    };
    const mgr = new SessionManager({
      openRoleSession, // **真实**编排入口：审批档装配真跑（不发模型请求、不执行任何命令）
      createPiAdapterFactory: () => (gate: WriteGate, capabilities?: unknown) => {
        captured.push(capabilities as Record<string, unknown> | undefined);
        return {
          async composeContext() {
            return { systemPrompt: "测试替身：不触网" };
          },
          async bindRole() {
            return {
              async prompt(): Promise<void> {},
              events(): AsyncIterable<SessionEvent> {
                return {
                  [Symbol.asyncIterator]() {
                    return { async next() { return { value: undefined as unknown as SessionEvent, done: true }; } };
                  },
                };
              },
              async dispose(): Promise<void> {},
            };
          },
        } as unknown as RuntimeAdapter;
      },
      createDemoAdapter: () => {
        throw new Error("本用例不应构造 demo 适配器");
      },
      buildProjectConfig,
      getListing: (root2) => (root2 === root ? listing : undefined),
      emitEvent: () => {},
      // 与 main.ts 生产形态同款：(c) 实件（真件——同一函数引用 + 默认规则集）＋ (a) 通道桩件
      // ——su 经 `shellOperatorOnly` 装配审批档（同一份实件，不另造规则集）。
      shellArming: buildDesktopShellArming(),
      shellOperatorChannel: operatorChannel,
      loadEffectiveConfig: loader,
    });

  createdManagers.push(mgr);
    const r = await mgr.open({ projectRoot: root, roleId: "su", runtime: "pi" });
    assert.equal(r.ok, true, "su 会话应能开启（真实装配；本路径不触网）");
    const caps = captured[0];
    const gate = caps?.shellGate as ShellGate | undefined;
    assert.ok(gate !== undefined, "**接通证据**：su 给审批档 ⇒ 能力面产出 ShellGate（Pi 适配器 run_shell 注册条件成立）");

    // (c)=allow ⇒ 免审批直接放行（**0 次审批卡**）。
    const ls = await gate!({ command: "ls -la", argv: ["ls", "-la"], cwd: root, toolCallId: "call-ls" });
    assert.equal(ls.allow, true, "只读白名单命令（ls）放行——su 审批档的免审批路径");
    assert.equal(prompts.length, 0, "只读白名单 ⇒ 不弹审批卡（0 次通道调用）");
    // 2026-10-29（方案 v2.1 §6.3）：显式写目标越界 ⇒ 写区守卫**直接拒绝**（不弹卡、不交 judge）。
    const rm = await gate!({ command: "rm -rf x", argv: ["rm", "-rf", "x"], cwd: root, toolCallId: "call-rm" });
    assert.equal(rm.allow, false, "显式写目标越界（rm 项目根）⇒ 拒绝");
    if (!rm.allow) assert.match(rm.reason, /写边界|禁写|写目标/);
    assert.equal(prompts.length, 0, "写区守卫拒绝不弹卡");
    // (c)=risky 且无显式写目标（curl 网络）⇒ 出 1 卡；客户批准 ⇒ 执行。
    const curl = await gate!({ command: "curl https://example.com", argv: ["curl", "https://example.com"], cwd: root, toolCallId: "call-curl" });
    assert.equal(prompts.length, 1, "risky（curl）⇒ 出 1 张客户审批卡");
    assert.equal(curl.allow, true, "客户批准 ⇒ 执行");
    assert.match(prompts[0].reason ?? "", /^su-审批档\[(risky|review|deny)\]/, "卡片原因＝审批档固定前缀 + 档位");
    // 客户拒绝 ⇒ 拒绝（fail-closed）。
    outcome = "deny";
    const curlDenied = await gate!({ command: "curl https://example.com/deny", argv: ["curl", "https://example.com/deny"], cwd: root, toolCallId: "call-curl2" });
    assert.equal(curlDenied.allow, false, "客户拒绝 ⇒ 拒绝（fail-closed）");
    assert.equal(prompts.length, 2);
    // (c)=review 同样交客户审批（不是只读档式的直接拒）。
    // 2026-10-31（A2 §5.4/P7 影响同步，C1 逐条列明）：裸 `node --test` 已被 (c) 确定性白名单放行为
    // `c-allow`（0 卡、0 judge，**所有角色**含内置治理角色）——不再是 review 样本；`node --test ../outside.test.ts`
    // 会被写目标守卫按越界脚本拒（也不出卡）。改用**不命中**白名单的 `tsc -p tsconfig.json`（review、写守卫不拦），
    // 保留「review ⇒ 出卡交客户审批」断言。
    const nodeTest = await gate!({ command: "tsc -p tsconfig.json", argv: ["tsc", "-p", "tsconfig.json"], cwd: root, toolCallId: "call-nt" });
    assert.equal(prompts.length, 3, "review ⇒ 同样出卡交客户审批");
    assert.equal(nodeTest.allow, false, "当前桩件答案为拒绝 ⇒ 不执行");
    await stopBounded(mgr);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ————————————————— M-1（2026-10-12 客户裁定「这个太丑了」）：应用内确认卡 —————————————————

test("M-1 数据面：白话摘要只取命令首词（不编意图）；升级原因译人话（行话不外露）；命令原文逐字", () => {
  // 摘要：取命令**首词**（可执行名）——事实转抄，不替命令「猜意图」；无从概括 ⇒ null。
  assert.equal(shellIntentSummary("ls -la"), "它会在项目里执行：ls");
  assert.equal(shellIntentSummary("  git   commit -m x"), "它会在项目里执行：git");
  assert.equal(shellIntentSummary("\n\nrm -rf build"), "它会在项目里执行：rm", "空行在前的取首个非空行");
  assert.equal(shellIntentSummary(""), null, "空命令 ⇒ null（渲染侧隐藏该行——**绝不编**）");
  assert.equal(shellIntentSummary("   \n  "), null);

  // 升级原因人话映射：截图里的三档行话一律不原样外露（不含 pm/risky/JSON 等内部用语）。
  const risky = plainReasonFor("risky 命令：pm 判放行，仍须操作者确认（pm 不是终审，客户才是）");
  assert.ok(risky.includes("风险") && !risky.includes("pm") && !/risky/i.test(risky), "risky → 人话且无内部用语");
  const timeout = plainReasonFor("pm 审读超时");
  assert.ok(timeout.includes("超时") && timeout.includes("fail-closed") && !timeout.includes("pm"));
  const nonJson = plainReasonFor("pm 判定 JSON 不合法");
  assert.ok(!/json/i.test(nonJson) && nonJson.includes("无法解析"), "non-json → 人话（「无法解析」，不露行话）");
  const unavailable = plainReasonFor("未接入 pm 审读会话");
  assert.ok(unavailable.includes("不可用") && !unavailable.includes("pm"));
  const unsure = plainReasonFor("pm 拿不准，交操作者");
  assert.ok(unsure.includes("拿不准") && !unsure.includes("pm"));
  const unknown = plainReasonFor("某种全新未识别原因-XYZ");
  assert.ok(!unknown.includes("XYZ") && unknown.includes("fail-closed"), "未识别：给通用 fail-closed 句（不把原话丢给客户、不替审核编结论）");
  assert.equal(plainReasonFor(undefined), plainReasonFor(""), "缺省同解（通用句）");

  // ——— su 审批档（客户裁定 2026-10-17）：**行首前缀优先**，三档各用其档位名；三条必备披露 ———
  const tierNames = { risky: "风险命令（risky）", review: "未自动判定（review）", deny: "硬拒类（deny）" } as const;
  for (const tier of ["risky", "review", "deny"] as const) {
    const rawReason = `su-审批档[${tier}]：命中规则（ruleset:x）；批准后命令以当前 OS 用户权限执行，可能绕过 ANS 文件写边界。`;
    const plain = plainReasonFor(rawReason);
    assert.ok(plain.includes(tierNames[tier]), `${tier} → 使用其档位名`);
    assert.ok(plain.includes("逐条客户批准"), "su 文案含「逐条客户批准」");
    assert.ok(plain.includes("拒绝/超时/通道不可用 = 拒绝"), "su 文案含「拒绝/超时/通道不可用 = 拒绝」");
    assert.ok(plain.includes("批准后可能绕过 ANS 文件写边界"), "su 文案含绕过写边界警告");
    assert.equal(plain.includes("自动审核判定这条命令有风险"), false, `前缀优先：${tier} 不得串到项目角色的 /risky/ 泛匹配文案`);
    assert.equal(plain.includes("su-审批档"), false, "不把内部前缀原样丢给客户");
  }
  // 前缀只在**行首**生效；项目角色原因里偶然出现同文字不得改变 policy。
  assert.equal(parseSuApprovalTier("说明里提到 su-审批档[risky] 但不位于行首"), null);
  assert.equal(parseSuApprovalTier("su-审批档[risky]：x"), "risky");
  assert.equal(parseSuApprovalTier(null), null);

  // 数据面构建：命令**逐字**（含元字符，不改写/不截断）；原文原因只进折叠详情供核查。
  const display = describeShellCommand(
    req("rm -rf build && echo hi", ["rm", "-rf", "build", "&&", "echo", "hi"], "D:/proj", "pm 拿不准，交操作者")
  );
  const payload = buildShellConfirmRequest("sc-1", display);
  assert.equal(payload.command, "rm -rf build && echo hi", "命令原文逐字（含元字符）");
  assert.equal(payload.summary, "它会在项目里执行：rm");
  assert.equal(payload.reasonRaw, "pm 拿不准，交操作者", "原文只进折叠详情（核查用）");
  assert.ok(payload.reasonPlain.includes("拿不准") && !payload.reasonPlain.includes("pm"));
  assert.deepEqual(payload.argvLines, display.argvLines, "argv 逐项行原样转抄");
  assert.equal(payload.cwd, "D:/proj");
  assert.equal(payload.tier, null, "项目角色三层链：tier 恒 null");
  assert.equal(payload.policy, "project", "项目角色三层链：policy=project");
  // su 审批档：三档数据面（tier/policy/plain reason）。
  for (const tier of ["risky", "review", "deny"] as const) {
    const suReason = `su-审批档[${tier}]：命中规则（ruleset:x）；批准后命令以当前 OS 用户权限执行，可能绕过 ANS 文件写边界。`;
    const suPayload = buildShellConfirmRequest(`sc-su-${tier}`, describeShellCommand(req("rm -rf build", ["rm", "-rf", "build"], "/proj", suReason)));
    assert.equal(suPayload.tier, tier, `su ${tier}：tier 如实解析`);
    assert.equal(suPayload.policy, "su-approval", `su ${tier}：policy=su-approval`);
    assert.equal(suPayload.reasonRaw, suReason, "原文只进折叠详情（逐字）");
    assert.ok(suPayload.reasonPlain.includes(tier === "deny" ? "硬拒类（deny）" : tier === "risky" ? "风险命令（risky）" : "未自动判定（review）"));
  }
});

// ————— 2026-10-19 客户反馈：审批档展示文案按实际内置治理角色显示（不再一律「SU」） —————

test("审批档角色化（纯映射）：六内置治理角色显示其注册名；su/缺省保持 SU；项目角色不显示治理角色名", () => {
  const reason = "su-审批档[risky]：命中规则（ruleset:x）；批准后命令以当前 OS 用户权限执行，可能绕过 ANS 文件写边界。";
  const builtInNames: [string, string][] = [
    ["chief", "幕僚"],
    ["product", "产品"],
    ["rapporteur", "策划"],
    ["nominator", "人事"],
    ["convener", "运营"],
    ["verifier", "质检"],
  ];
  for (const [roleId, name] of builtInNames) {
    assert.equal(approvalRoleDisplayName(roleId), name, `${roleId} 的展示名来自内置注册表`);
    const plain = plainReasonFor(reason, approvalRoleDisplayName(roleId));
    assert.ok(plain.startsWith(`${name} 审批档：风险命令（risky）——须逐条客户批准才执行`), `${name} 卡片按实际角色显示`);
    assert.equal(plain.includes("SU 审批档"), false, `${roleId} 不再显示「SU 审批档」`);
    assert.ok(plain.includes("批准后可能绕过 ANS 文件写边界"), "三条必备披露仍在");
    assert.ok(plain.includes("拒绝/超时/通道不可用 = 拒绝"), "fail-closed 披露仍在");
  }
  // single/su 与缺省（无角色上下文）保持旧文案逐字不变。
  assert.equal(approvalRoleDisplayName("su"), "SU");
  assert.equal(approvalRoleDisplayName(undefined), "SU");
  assert.equal(approvalRoleDisplayName(""), "SU");
  assert.ok(plainReasonFor(reason).startsWith("SU 审批档："), "缺省沿用旧文案（兼容既有调用方）");
  assert.ok(plainReasonFor(reason, "SU").startsWith("SU 审批档："));

  // 项目角色：不蹭治理角色名（其 reason 不带审批档前缀 ⇒ policy=project，走既有映射）。
  const projectPlain = plainReasonFor("risky：自动审核判定有风险", approvalRoleDisplayName("X"));
  for (const [, name] of builtInNames) {
    assert.equal(projectPlain.includes(name), false, `项目角色不显示治理角色名：${name}`);
  }
  assert.equal(projectPlain.includes("SU 审批档"), false, "项目角色不走审批档文案");

  // 数据面：reasonPlain 角色化；reasonRaw 的内部前缀逐字保留（解析兼容）。
  const built = buildShellConfirmRequest(
    "sc-verifier",
    describeShellCommand(req("rm -rf build", ["rm", "-rf", "build"], "/proj", reason)),
    approvalRoleDisplayName("verifier"),
  );
  assert.equal(built.tier, "risky", "内部档位解析不变");
  assert.equal(built.policy, "su-approval", "内部策略名不变");
  assert.ok(built.reasonPlain.startsWith("质检 审批档：风险命令（risky）"), "verifier 数据面按实际角色显示");
  assert.equal(built.reasonPlain.includes("SU 审批档"), false, "verifier 数据面不再出现「SU 审批档」");
  assert.equal(built.reasonRaw, reason, "内部 su-审批档[tier] 前缀保留不改（解析兼容）");
  assert.equal(parseSuApprovalTier(built.reasonRaw), "risky", "内部前缀仍可解析");
});

test("审批档角色化（presenter 接线）：metadata.roleId=verifier ⇒ 卡片「质检 / Proof 审批档」；su ⇒ SU；项目角色不显示治理名", async () => {
  const sent: ShellConfirmRequest[] = [];
  const p = createShellConfirmPresenter({ present: (r) => sent.push(r), cleanupAfterMs: 60000, env: {} });
  const reason = "su-审批档[risky]：命中规则（ruleset:x）；批准后命令以当前 OS 用户权限执行，可能绕过 ANS 文件写边界。";
  const suPrompt = req("rm -rf build", ["rm", "-rf", "build"], "/proj", reason);
  const signal = new AbortController().signal;

  const verifier = p.presenter.present(suPrompt, describeShellCommand(suPrompt), { roleId: "verifier", projectRoot: "/proj", runtime: "pi", signal });
  assert.equal(sent.length, 1, "卡片已推达");
  assert.ok(sent[0].reasonPlain.startsWith("质检 审批档：风险命令（risky）"), "verifier 卡片按实际角色显示");
  assert.equal(sent[0].reasonPlain.includes("SU 审批档"), false, "verifier 卡片不再出现「SU 审批档」");
  assert.equal(sent[0].reasonRaw, reason, "折叠详情仍是内部原文（解析兼容）");
  assert.equal(sent[0].tier, "risky");
  assert.equal(sent[0].policy, "su-approval");
  assert.equal(sent[0].roleId, "verifier", "payload 角色 id 照旧");
  assert.equal(p.respond({ id: sent[0].id, allow: false }).ok, true);
  await verifier;

  const su = p.presenter.present(suPrompt, describeShellCommand(suPrompt), { roleId: "su", projectRoot: "/proj", runtime: "pi", signal });
  assert.ok(sent[1].reasonPlain.startsWith("SU 审批档："), "single/su 保持「SU 审批档」");
  assert.equal(p.respond({ id: sent[1].id, allow: false }).ok, true);
  await su;

  // 项目角色（policy=project）：既有映射逐字不变，不出现任何治理角色名。
  const projectPrompt = req("npm test", ["npm", "test"], "/proj", "risky：自动审核判定有风险");
  const project = p.presenter.present(projectPrompt, describeShellCommand(projectPrompt), { roleId: "X", projectRoot: "/proj", runtime: "pi", signal });
  assert.equal(sent[2].policy, "project");
  assert.equal(sent[2].tier, null);
  for (const name of ["产品", "策划", "人事", "运营", "质检"]) {
    assert.equal(sent[2].reasonPlain.includes(name), false, `项目角色卡片不显示治理角色名：${name}`);
  }
  assert.equal(sent[2].reasonPlain.includes("SU 审批档"), false);
  assert.equal(p.respond({ id: sent[2].id, allow: false }).ok, true);
  await project;
});

// ————— 2026-11-08（W5-D，方案 P1.3 §2.5.2）：卡面加法字段 entry / protectedScope / roleId —————
// 只做展示字段转抄：缺省不写（旧卡面逐字不变），未知值不伪造；不改变任何放行判定。

test("审批卡数据面（W5-D 加法）：entry/protectedScope 由构建参数写入；roleId 可选；缺省/未知值不出现", () => {
  const display = describeShellCommand(req("npm test", ["npm", "test"], "/proj", "risky：自动审核判定有风险"));
  // 旧调用方（无第四参）：三个加法字段全部缺省——既有卡面逐字不变。
  const base = buildShellConfirmRequest("sc-base", display);
  assert.equal(base.entry, undefined, "无入口事实 ⇒ entry 缺省");
  assert.equal(base.protectedScope, undefined, "无保护事实 ⇒ protectedScope 缺省");
  assert.equal(base.roleId, undefined, "无角色事实 ⇒ roleId 缺省");
  assert.equal(base.command, "npm test", "既有字段逐字不变");
  assert.equal(base.policy, "project", "既有字段逐字不变");

  const bg = buildShellConfirmRequest("sc-bg", display, undefined, {
    entry: "start_background_task",
    roleId: "product",
    protectedScope: true,
  });
  assert.equal(bg.entry, "start_background_task", "后台任务入口如实转抄");
  assert.equal(bg.roleId, "product", "roleId 如实转抄");
  assert.equal(bg.protectedScope, true, "受保护项目标识如实转抄");

  const fg = buildShellConfirmRequest("sc-fg", display, undefined, { entry: "run_shell" });
  assert.equal(fg.entry, "run_shell", "前台命令入口如实转抄");
  assert.equal(fg.protectedScope, undefined, "未给保护事实 ⇒ 不写");

  // 运行时防御：未知入口值 / 非 true 的保护标记 / 空 roleId 一律不写（不伪造卡面事实）。
  const bogus = buildShellConfirmRequest("sc-bogus", display, undefined, {
    entry: "write_file" as never,
    roleId: "",
    protectedScope: false,
  });
  assert.equal(bogus.entry, undefined, "未知入口值不写");
  assert.equal(bogus.roleId, undefined, "空 roleId 不写");
  assert.equal(bogus.protectedScope, undefined, "false 不写（仅 true 表示受保护项目）");
});

test("审批卡 presenter（W5-D 接线）：prompt.entry/protectedScope 写入请求；roleId 以 prompt 优先、metadata 兜底；既有字段不变", async () => {
  const sent: ShellConfirmRequest[] = [];
  const p = createShellConfirmPresenter({ present: (r) => sent.push(r), cleanupAfterMs: 60000, env: {} });
  const signal = new AbortController().signal;
  const reason = "risky：自动审核判定有风险";

  // 后台任务 + 受保护项目：两个加法字段随请求推达渲染侧（仅展示，判定不在此）。
  const bgPrompt: OperatorPrompt = {
    ...req("npm install", ["npm", "install"], "/proj", reason),
    entry: "start_background_task",
    roleId: "product",
    protectedScope: true,
  };
  const bg = p.presenter.present(bgPrompt, describeShellCommand(bgPrompt), { roleId: "product", projectRoot: "/proj", runtime: "pi", signal });
  assert.equal(sent.length, 1, "卡片已推达");
  assert.equal(sent[0].entry, "start_background_task", "presenter 把 prompt.entry 写入请求");
  assert.equal(sent[0].protectedScope, true, "presenter 把 prompt.protectedScope 写入请求");
  assert.equal(sent[0].roleId, "product", "prompt.roleId 写入请求（与 metadata 一致）");
  assert.equal(sent[0].command, "npm install", "既有卡面字段逐字不变");
  assert.equal(sent[0].reasonRaw, reason, "既有折叠原文逐字不变");
  assert.equal(sent[0].cwd, "/proj");
  assert.equal(p.respond({ id: sent[0].id, allow: false }).ok, true);
  await bg;

  // prompt.roleId 与 metadata.roleId 冲突 ⇒ prompt.roleId 优先（审核链入口事实 > 展示元数据；二者都来自宿主）。
  const promptRole: OperatorPrompt = { ...req("npm test", ["npm", "test"]), roleId: "verifier" };
  const pr = p.presenter.present(promptRole, describeShellCommand(promptRole), { roleId: "product", projectRoot: "/proj", runtime: "pi", signal });
  assert.equal(sent[1].roleId, "verifier", "prompt.roleId 优先");
  assert.equal(sent[1].entry, undefined, "未给 entry ⇒ 字段缺省（旧卡面不变）");
  assert.equal(sent[1].protectedScope, undefined, "未给 protectedScope ⇒ 字段缺省");
  assert.equal(p.respond({ id: sent[1].id, allow: false }).ok, true);
  await pr;

  // 无 prompt.roleId ⇒ metadata.roleId 兜底（既有行为逐字保留）。
  const plain = req("npm test", ["npm", "test"]);
  const mr = p.presenter.present(plain, describeShellCommand(plain), { roleId: "X", projectRoot: "/proj", runtime: "pi", signal });
  assert.equal(sent[2].roleId, "X", "metadata.roleId 兜底");
  assert.equal(sent[2].entry, undefined);
  assert.equal(sent[2].protectedScope, undefined);
  assert.equal(p.respond({ id: sent[2].id, allow: false }).ok, true);
  await mr;
});

test("M-1 presenter：恰 allow:true 才放行；拒绝/缺字段 → 不放行；未知 id → expired；关窗 ⇒ 全部不放行", async () => {
  const sent: ShellConfirmRequest[] = [];
  const p = createShellConfirmPresenter({ present: (r) => sent.push(r), cleanupAfterMs: 60000, env: {} });
  const prompt = req("ls -la", ["ls", "-la"], "/proj");

  const d1 = p.presenter.present(prompt, describeShellCommand(prompt));
  assert.equal(sent.length, 1, "应把数据面推给界面");
  assert.equal(sent[0].command, "ls -la");
  assert.equal(p.respond({ id: sent[0].id, allow: true }).ok, true, "回包受理");
  assert.deepEqual(await d1, { allow: true }, "恰 allow:true ⇒ 放行");

  const d2 = p.presenter.present(prompt, describeShellCommand(prompt));
  assert.equal(p.respond({ id: sent[1].id, allow: false }).ok, true);
  assert.deepEqual(await d2, { allow: false }, "拒绝（Esc/关闭同路）⇒ 不放行");

  const d3 = p.presenter.present(prompt, describeShellCommand(prompt));
  assert.equal(p.respond({ id: sent[2].id }).ok, true, "缺 allow 字段的回包也受理");
  assert.deepEqual(await d3, { allow: false }, "缺字段/非布尔一律不放行（**恰 true 才放行**）");

  const d4 = p.presenter.present(prompt, describeShellCommand(prompt));
  p.rejectAllPending("窗口已关闭");
  assert.deepEqual(await d4, { allow: false }, "关窗（rejectAllPending）⇒ 全部不放行（fail-closed）");
  assert.equal(p.pendingCount(), 0, "关窗后无挂起残留");

  const exp = p.respond({ id: "sc-旧回包", allow: true });
  assert.equal(exp.ok, false);
  assert.equal(exp.expired, true, "未知 id（超时/重启后的旧回包）→ expired（**不放行**）");
  assert.equal((exp as { allow?: unknown }).allow, undefined, "失效回包不携带任何放行语义");
});

test("M-1 presenter 兜底与失败：清理兜底解析为不放行（无泄漏）；推送抛错（窗口已关）⇒ 上抛（通道归 unavailable）", async () => {
  const sent: ShellConfirmRequest[] = [];
  const p = createShellConfirmPresenter({ present: (r) => sent.push(r), cleanupAfterMs: 30, env: {} });
  const prompt = req("ls", ["ls"], "/proj");
  const d = p.presenter.present(prompt, describeShellCommand(prompt));
  assert.deepEqual(await d, { allow: false }, "清理兜底 ⇒ 不放行（fail-closed；判定语义仍由通道先到者为准）");
  assert.equal(p.pendingCount(), 0, "兜底后登记清空（无泄漏）");
  assert.equal(p.respond({ id: sent[0].id, allow: true }).expired, true, "兜底后迟到的回包 → expired（绝不放行）");

  const throwing = createShellConfirmPresenter({
    present: () => {
      throw new Error("窗口已关闭，无法呈现 shell 确认请求");
    },
    cleanupAfterMs: 1000,
    env: {},
  });
  await assert.rejects(
    () => throwing.presenter.present(prompt, describeShellCommand(prompt)),
    /窗口已关闭/,
    "推送失败应上抛（createDesktopOperatorChannel 归 unavailable——fail-closed，绝不当「没人问就放行」）"
  );
  assert.equal(throwing.pendingCount(), 0, "抛错路径不得留下挂起登记");
});

test("M-1：shell 确认**不再用原生对话框**——(a) 层为应用内卡（通道两端齐备；旧文本墙路径退役）", () => {
  const mainSrc = fs.readFileSync(path.join(APP_DIR, "main.ts"), "utf8");
  assert.ok(!mainSrc.includes("dialog.showMessageBox"), "main.ts 不得再用原生对话框做 shell 确认（客户：「这个太丑了」）");
  assert.ok(!mainSrc.includes("createElectronOperatorPresenter"), "旧原生 presenter 已退役");
  for (const name of ["shellConfirm", "shellEscalation"]) {
    const presenter = mainSrc.split(`const ${name} = `)[1]?.split("\n  });")[0];
    assert.ok(presenter?.includes('presentWorkbenchCard("shell:confirm-request", request)'), `${name} 应经工作台推送应用内卡`);
    assert.ok(mainSrc.includes(`win.on("closed", () => ${name}.rejectAllPending(`), `关窗时拒绝所有挂起的 ${name}`);
  }
  assert.ok(mainSrc.includes("if (!win.isDestroyed() && (win !== workbenchWindow || !mcpWorkbench.current())) win.webContents.send(channel, payload);"),
    "本地卡只能发送到未关闭且未切换至其他项目的窗口");
  assert.ok(mainSrc.includes("if (workbenchOwner) mcpWorkbench.present(workbenchOwner, channel, payload);"),
    "工作台转发须绑定原所属项目");
  assert.ok(mainSrc.includes('registerHandler("shell:confirm-response", (event, input) => respondCard(event, "shell:confirm-request", input))'),
    "main 经窗口作用域注册器受理决定回包");
  assert.ok(mainSrc.includes("buildDesktopOperatorChannel(shellConfirm.presenter,"), "arm 接线改用应用内卡 presenter");
  const preloadSrc = fs.readFileSync(path.join(APP_DIR, "preload.cjs"), "utf8");
  assert.ok(preloadSrc.includes('"shell:confirm-request"') && preloadSrc.includes("onShellConfirm"), "preload 应订阅确认请求");
  assert.ok(
    preloadSrc.includes('"shell:confirm-response"') && preloadSrc.includes("shellConfirmRespond"),
    "preload 应暴露决定回包（恰 allow:true 才作为放行）"
  );
});

// ————————————————— 会话构造路径的 arm 接缝（可对接、默认不合闸） —————————————————

const FAKE_LISTING: ProjectListing = {
  projectRoot: FIXTURE_ROOT,
  roles: [
    {
      roleId: "A",
      cardPath: "角色卡/A/role-card.md",
      boundaryPath: "角色卡/A/boundary.yaml",
      cardText: "# 角色 A",
      boundary: {
        entries: [{ root: "project", path: "src/a.ts", kind: "file", purpose: "p" }],
        boundarySource: "角色卡/A/boundary.yaml",
        acceptance: { accepted: false, source: "" },
      },
    },
  ],
  warnings: [],
  hasRoles: true,
  primaryRoleId: "A",
};

function fakeHandle(): RoleSessionHandle {
  return {
    async send(): Promise<void> {},
    events(): AsyncIterable<SessionEvent> {
      return {
        [Symbol.asyncIterator]() {
          return { async next() { return { value: undefined as unknown as SessionEvent, done: true }; } };
        },
      };
    },
    async dispose(): Promise<void> {},
  };
}

/** 注入确定性载入器（避免命盘 fs）：无 `.ans` → 回退运行期同意（即入参 fallback）。 */
const STUB_LOADER = async (opts: { fallback: import("../../src/model/role.ts").ProjectConfig }) => ({
  project: opts.fallback,
  source: {
    kind: "builtin-fallback" as const,
    path: "",
    acceptance: opts.fallback.governanceBoundary!.acceptance,
    pinPaths: [],
  },
});

test("arm 接缝（历史形状）：不提供已装配 shellGate → pi 工厂收到 undefined（该接缝缺省即不合闸）", async () => {
  const captured: (ShellGate | undefined)[] = [];
  const mgr = new SessionManager({
    openRoleSession: async () => fakeHandle(),
    createPiAdapterFactory: (_project, shellGate) => {
      captured.push(shellGate);
      return () => ({}) as unknown as RuntimeAdapter;
    },
    createDemoAdapter: () => {
      throw new Error("本用例不应构造 demo 适配器");
    },
    buildProjectConfig,
    getListing: (root) => (root === FAKE_LISTING.projectRoot ? FAKE_LISTING : undefined),
    emitEvent: () => {},
    loadEffectiveConfig: STUB_LOADER,
  });
  createdManagers.push(mgr);
  const r = await mgr.open({ projectRoot: FAKE_LISTING.projectRoot, roleId: "A", runtime: "pi" });
  assert.equal(r.ok, true);
  assert.equal(captured.length, 1, "pi 路径应调用工厂一次");
  assert.equal(captured[0], undefined, "缺省不提供已装配 gate ⇒ undefined（历史接缝；I-1 的 arm 走 shellOperatorChannel）");
  await stopBounded(mgr);
});

test("arm 接缝（历史形状）：提供已装配 shellGate → 原样透传给 pi 工厂（保留给直接持 gate 的调用方）", async () => {
  const shellGate: ShellGate = async () => ({ allow: true, by: "operator:test" });
  const captured: (ShellGate | undefined)[] = [];
  const mgr = new SessionManager({
    openRoleSession: async () => fakeHandle(),
    createPiAdapterFactory: (_project, sg) => {
      captured.push(sg);
      return () => ({}) as unknown as RuntimeAdapter;
    },
    createDemoAdapter: () => {
      throw new Error("本用例不应构造 demo 适配器");
    },
    buildProjectConfig,
    getListing: (root) => (root === FAKE_LISTING.projectRoot ? FAKE_LISTING : undefined),
    emitEvent: () => {},
    shellGate,
    loadEffectiveConfig: STUB_LOADER,
  });
  createdManagers.push(mgr);
  const r = await mgr.open({ projectRoot: FAKE_LISTING.projectRoot, roleId: "A", runtime: "pi" });
  assert.equal(r.ok, true);
  assert.equal(captured[0], shellGate, "提供时应把门禁原样透传给 Pi 适配器工厂");
  await stopBounded(mgr);
});

test("I-1 注入判据：**项目角色**会话收到 (a) 通道 + (c) 实件（三层链）；su（内置治理角色）不接 (b)/(a)——改收**只读档**（同一份 (c) 实件）", async () => {
  const listing: ProjectListing = {
    projectRoot: FIXTURE_ROOT,
    roles: [
      {
        roleId: "su",
        cardPath: "",
        boundaryPath: "",
        cardText: "su",
        boundary: { entries: [], boundarySource: "<built-in>", acceptance: { accepted: false, source: "" } },
        builtIn: true,
      },
      {
        roleId: "A",
        cardPath: "角色卡/A/role-card.md",
        boundaryPath: "角色卡/A/boundary.yaml",
        cardText: "A",
        boundary: {
          entries: [{ root: "project", path: "src/a.ts", kind: "file", purpose: "p" }],
          boundarySource: "角色卡/A/boundary.yaml",
          acceptance: { accepted: false, source: "" },
        },
      },
    ],
    warnings: [],
    hasRoles: true,
    primaryRoleId: "su",
  };
  const channel: OperatorChannelFn = async () => ({ outcome: "deny", operatorId: "test", reason: "替身拒绝" });
  // I-1 补丁：(c) 实件桩件（**引用同一性**断言用；绝不真跑命令）。
  const armingStub = {
    classifyShell: () => "allow" as const,
    rules: { version: "桩件" },
  };
  const captured: {
    roleId: string;
    shellOperatorChannel?: OperatorChannelFn;
    shellArming?: unknown;
    shellOperatorOnly?: { classifyShell?: unknown; rules?: unknown; operatorChannel?: OperatorChannelFn };
    shellReadonly?: unknown;
  }[] = [];
  const mgr = new SessionManager({
    openRoleSession: async (input) => {
      captured.push({
        roleId: input.roleId,
        shellOperatorChannel: input.shellOperatorChannel,
        shellArming: (input as { shellArming?: unknown }).shellArming,
        shellOperatorOnly: (input as { shellOperatorOnly?: { classifyShell?: unknown; rules?: unknown; operatorChannel?: OperatorChannelFn } }).shellOperatorOnly,
        shellReadonly: (input as { shellReadonly?: unknown }).shellReadonly,
      });
      return fakeHandle();
    },
    createPiAdapterFactory: () => () => ({}) as unknown as RuntimeAdapter,
    createDemoAdapter: () => {
      throw new Error("本用例不应构造 demo 适配器");
    },
    buildProjectConfig,
    getListing: (root) => (root === FIXTURE_ROOT ? listing : undefined),
    emitEvent: () => {},
    shellOperatorChannel: channel,
    shellArming: armingStub as never,
    loadEffectiveConfig: STUB_LOADER,
  });
  await openOk(mgr, { projectRoot: FIXTURE_ROOT, roleId: "A", runtime: "pi" });
  await openOk(mgr, { projectRoot: FIXTURE_ROOT, roleId: "su", runtime: "pi" });
  const a = captured.find((c) => c.roleId === "A");
  const su = captured.find((c) => c.roleId === "su");
  // ——— 项目角色：三层链逐字不变 ———
  assert.equal(typeof a!.shellOperatorChannel, "function", "项目角色应收到绑定本会话生命周期的 (a) 通道");
  assert.deepEqual(await a!.shellOperatorChannel!({ command: "fixture", argv: ["fixture"], cwd: "/proj", toolCallId: "D1" }), await channel({ command: "fixture", argv: ["fixture"], cwd: "/proj", toolCallId: "D1" }), "绑定包装仍原样转交通道裁决");
  assert.equal(a!.shellArming, armingStub, "(c) 实件应**原引用**下发给项目角色（装配面不加工——引用同一性）");
  assert.equal(a!.shellOperatorOnly, undefined, "项目角色不走 su 审批档（仍三层链）");
  assert.equal(a!.shellReadonly, undefined, "项目角色不带 shellReadonly（照旧走 (c)/(b)/(a) 三层链，逐字不变）");
  // ——— su 审批档（客户裁定 2026-10-17）：operator-only 注入、**不传** readonly ———
  assert.equal(su!.shellOperatorChannel, undefined, "su 不再直接收 shellOperatorChannel（(a) 通道在 shellOperatorOnly 内）");
  assert.equal(su!.shellArming, undefined, "su 不接三层链（不自审）");
  assert.equal(su!.shellReadonly, undefined, "su **不再**收到旧只读档 shellReadonly（改走审批档）");
  assert.ok(su!.shellOperatorOnly, "su 应收到 shellOperatorOnly（审批档）");
  {
    const only = su!.shellOperatorOnly!;
    assert.equal(only.classifyShell, armingStub.classifyShell, "shellOperatorOnly.classifyShell 恰为 (c) 实件同一函数引用");
    assert.equal(only.rules, armingStub.rules, "shellOperatorOnly.rules 恰为 (c) 实件同一引用");
    assert.equal(typeof only.operatorChannel, "function", "shellOperatorOnly.operatorChannel 应为绑定的 (a) 通道");
    assert.deepEqual(
      await only.operatorChannel!({ command: "fixture", argv: ["fixture"], cwd: "/proj", toolCallId: "D2" }),
      await channel({ command: "fixture", argv: ["fixture"], cwd: "/proj", toolCallId: "D2" }),
      "su 的 (a) 通道同样原样转交裁决",
    );
  }
  await stopBounded(mgr);
});

test("I-1 补丁：未 arm（未配置两件）时**什么都不传**——输入里不出现两个字段（等同不注入）", async () => {
  let seen: Record<string, unknown> | null = null;
  const mgr = new SessionManager({
    openRoleSession: async (input) => {
      seen = input as unknown as Record<string, unknown>;
      return fakeHandle();
    },
    createPiAdapterFactory: () => () => ({}) as unknown as RuntimeAdapter,
    createDemoAdapter: () => {
      throw new Error("本用例不应构造 demo 适配器");
    },
    buildProjectConfig,
    getListing: (root) => (root === FAKE_LISTING.projectRoot ? FAKE_LISTING : undefined),
    emitEvent: () => {},
    loadEffectiveConfig: STUB_LOADER,
  });
  await mgr.open({ projectRoot: FAKE_LISTING.projectRoot, roleId: "A", runtime: "pi" });
  assert.ok(seen, "应开启过一次会话");
  assert.ok(!("shellOperatorChannel" in (seen as object)), "未配置 ⇒ (a) 字段不出现（不注入）");
  assert.ok(!("shellArming" in (seen as object)), "未配置 ⇒ (c) 字段不出现（不注入）");
  assert.ok(!("shellOperatorOnly" in (seen as object)), "未配置 ⇒ 审批档字段不出现（不 arm）");
  assert.ok(!("shellReadonly" in (seen as object)), "未配置 ⇒ shellReadonly 字段不出现（项目角色不带——照旧）");
  await stopBounded(mgr);
});

test("su 审批档 fail-closed：deps.shellArming 缺省 ⇒ su 连 shellOperatorOnly/shellOperatorChannel/shellReadonly 都不注入（能力缺席 = 不 arm，绝不放宽）", async () => {
  // 「缺省/构造失败 ⇒ 不传」（任务口径：fail-closed）。与上例同款，但开的是**内置治理角色（su）**——
  // 正是审批档的目标会话；缺件时它同样**什么都拿不到**（不降级、不放宽）。
  const listing: ProjectListing = {
    projectRoot: FIXTURE_ROOT,
    roles: [
      {
        roleId: "su",
        cardPath: "",
        boundaryPath: "",
        cardText: "su",
        boundary: { entries: [], boundarySource: "<built-in>", acceptance: { accepted: false, source: "" } },
        builtIn: true,
      },
    ],
    warnings: [],
    hasRoles: true,
    primaryRoleId: "su",
  };
  let seen: Record<string, unknown> | null = null;
  const mgr = new SessionManager({
    openRoleSession: async (input) => {
      seen = input as unknown as Record<string, unknown>;
      return fakeHandle();
    },
    createPiAdapterFactory: () => () => ({}) as unknown as RuntimeAdapter,
    createDemoAdapter: () => {
      throw new Error("本用例不应构造 demo 适配器");
    },
    buildProjectConfig,
    getListing: (root) => (root === FIXTURE_ROOT ? listing : undefined),
    emitEvent: () => {},
    // 刻意不提供 shellArming（(c) 实件构造失败/未接线的主进程形态）——即便通道在场也不得半装。
    shellOperatorChannel: async () => ({ outcome: "deny", operatorId: "test", reason: "替身拒绝" }),
    loadEffectiveConfig: STUB_LOADER,
  });
  await openOk(mgr, { projectRoot: FIXTURE_ROOT, roleId: "su", runtime: "pi" });
  assert.ok(seen, "应开启过一次 su 会话");
  assert.ok(!("shellOperatorOnly" in (seen as object)), "deps.shellArming 缺省 ⇒ su 不注入 shellOperatorOnly（不 arm——绝不半装/放宽）");
  assert.ok(!("shellReadonly" in (seen as object)), "su 不再注入旧只读档 shellReadonly");
  assert.ok(!("shellArming" in (seen as object)), "su 也不收三层链的 (c) 字段（不接 (b)）");
  assert.ok(!("shellOperatorChannel" in (seen as object)), "su 不经 shellOperatorChannel 字段（(a) 通道在 shellOperatorOnly 内）");
  await stopBounded(mgr);
});

test("arm 只影响 pi 路径：demo 路径不构造 pi 工厂（无 shell 入口）", async () => {
  let piCalls = 0;
  const mgr = new SessionManager({
    openRoleSession: async () => fakeHandle(),
    createPiAdapterFactory: () => {
      piCalls += 1;
      return () => ({}) as unknown as RuntimeAdapter;
    },
    createDemoAdapter: () => ({}) as unknown as RuntimeAdapter,
    buildProjectConfig,
    getListing: (root) => (root === FAKE_LISTING.projectRoot ? FAKE_LISTING : undefined),
    emitEvent: () => {},
    loadEffectiveConfig: STUB_LOADER,
  });
  createdManagers.push(mgr);
  const r = await mgr.open({ projectRoot: FAKE_LISTING.projectRoot, roleId: "A", runtime: "demo" });
  assert.equal(r.ok, true);
  assert.equal(piCalls, 0, "demo 路径不得走 pi 工厂（arm 与 demo 无关）");
  await stopBounded(mgr);
});

// ————— F-4（2026-10-16 客户批准）：确认超时与 shell 审核预算对齐 + 超时/中止原因分流 + 诊断补录 —————
// 真机 F-4：闸侧注入了 ANS_PI_SHELL_REVIEW_TIMEOUT_MS=300000，桌面通道内部 120s 独立默认把人工确认窗口
// 静默钳制在 120s（presented→deny 恰 120.000s），超时又被误报成「无人值守？/本轮已结束」。

test("F-4-T1 超时取值链：专用 env 优先 → 未设时**跟随 ANS_PI_SHELL_REVIEW_TIMEOUT_MS**（注入小值断言实际等待随之变化）→ 都未设 120000；非法值沿链回退", async () => {
  // ① 专用 env 优先：40ms 生效（审核预算 5000ms 不生效）。
  {
    const presenter: OperatorPresenter = { present() { return new Promise<{ allow: boolean }>(() => {}); } };
    const ch = createDesktopOperatorChannel({ presenter, operatorId: "t", env: { ANS_DESKTOP_OPERATOR_CONFIRM_TIMEOUT_MS: "40", ANS_PI_SHELL_REVIEW_TIMEOUT_MS: "5000" } });
    const t0 = Date.now();
    const res = await ch(req("ls", ["ls"]));
    assert.equal(res.outcome, "unavailable", "超时 = 非放行（fail-closed 不变）");
    assert.match((res as { reason: string }).reason, /超时（>40ms）/, "通道 reason 携带生效时限");
    assert.ok(Date.now() - t0 < 2000, "实际等待 ≈40ms（不是 5000、也不是 120000）");
  }
  // ② 未设专用 env ⇒ 跟随 shell 审核预算——「审核预算放宽到 300s」从此真正覆盖人工确认等待。
  {
    const presenter: OperatorPresenter = { present() { return new Promise<{ allow: boolean }>(() => {}); } };
    const ch = createDesktopOperatorChannel({ presenter, operatorId: "t", env: { ANS_PI_SHELL_REVIEW_TIMEOUT_MS: "60" } });
    const t0 = Date.now();
    const res = await ch(req("ls", ["ls"]));
    assert.match((res as { reason: string }).reason, /超时（>60ms）/, "跟随审核预算（>60ms）");
    assert.ok(Date.now() - t0 < 2000, "实际等待 ≈60ms（旧实现：恒 120000 静默钳制）");
  }
  // ③ 都未设 ⇒ 默认 120000（常量如实；即时作答的 presenter 不会真等到超时）。
  {
    assert.equal(DEFAULT_OPERATOR_CONFIRM_TIMEOUT_MS, 120000);
    const ch = createDesktopOperatorChannel({ presenter: { async present() { return { allow: true }; } }, operatorId: "t", env: {} });
    assert.equal((await ch(req("ls", ["ls"]))).outcome, "allow", "无超时发生、判定照常");
  }
  // ④ 非法值沿链回退：专用非法 → 落到审核预算；两者皆非法 → 默认；不炸、不放行面变化。
  {
    const presenter: OperatorPresenter = { present() { return new Promise<{ allow: boolean }>(() => {}); } };
    const ch = createDesktopOperatorChannel({ presenter, operatorId: "t", env: { ANS_DESKTOP_OPERATOR_CONFIRM_TIMEOUT_MS: "nope", ANS_PI_SHELL_REVIEW_TIMEOUT_MS: "35" } });
    const res = await ch(req("ls", ["ls"]));
    assert.match((res as { reason: string }).reason, /超时（>35ms）/, "专用非法 ⇒ 沿链落到审核预算");
  }
  {
    const ch = createDesktopOperatorChannel({ presenter: { async present() { return { allow: false }; } }, operatorId: "t", env: { ANS_DESKTOP_OPERATOR_CONFIRM_TIMEOUT_MS: "0", ANS_PI_SHELL_REVIEW_TIMEOUT_MS: "-5" } });
    assert.equal((await ch(req("ls", ["ls"]))).outcome, "deny", "非法 env 不炸、判定照常（回退默认）");
  }
  // ⑤ 接线钉：env 名从编排单一来源只读导入（读取用常量、字面量只出现在 import 说明与注释里）；
  // presenter 兜底缺省随同一取值链（+5000 给通道先手）。
  const src = fs.readFileSync(path.join(APP_DIR, "desktop", "operator-channel.ts"), "utf8");
  assert.ok(
    src.includes('import { SHELL_REVIEW_TIMEOUT_ENV } from "../../src/common/编排/shell-deadline.ts"') &&
      src.includes("env[SHELL_REVIEW_TIMEOUT_ENV]"),
    "审核预算 env 名从 shell-deadline.ts 只读导入并用常量读取（单一来源，不自写字面量）"
  );
  assert.ok(/opts\.cleanupAfterMs \?\? readConfirmTimeoutMs\(env\) \+ 5000/.test(src), "presenter 清理兜底缺省随同一取值链（+5000 给通道先手）");
});

test("F-4-T2 到期原因分流：超时中止的失效文案 = 如实超时文案（含时限与恢复指引，不再误报「本轮已结束」）；轮次中止保留原文案（组合信号 reason 驱动，Node 24 传播首验）", async () => {
  // ① 超时：通道在 timeoutMs 处以**带标记 reason** 中止组合信号 ⇒ presenter 的 cancel 按 reason 分流。
  {
    const sent: ShellConfirmRequest[] = [];
    const expired: { reason?: string }[] = [];
    const presenter = createShellConfirmPresenter({ present: (r) => sent.push(r), cleanupAfterMs: 60000, env: {}, onExpired: (p) => expired.push(p as { reason?: string }) });
    const turn = new AbortController();
    const ch = createDesktopOperatorChannel({ presenter: presenter.presenter, operatorId: "op", timeoutMs: 40 });
    const started = ch(req("ls", ["ls"]), { roleId: "A", projectRoot: "/proj", runtime: "pi", signal: turn.signal });
    const res = await started;
    assert.equal(res.outcome, "unavailable", "超时仍落 unavailable（编排据此拒——fail-closed 逐字不变）");
    assert.equal(expired.length, 1, "操作者侧收到失效通知（session:operator-expired 的数据面）");
    assert.equal(expired[0]?.reason, "操作者确认超时（>40ms），未获放行——可让角色重新发起。", "到期文案如实指向**超时**（含实际时限与恢复指引）");
    assert.equal(presenter.pendingCount(), 0, "超时后挂起清空（无泄漏）");
    turn.abort(); // 收尾（此时 listener 已随 finish 移除）
  }
  // ② 轮次中止（无标记 reason ⇒ 默认 AbortError）：保留原文案；结论仍为非放行（deny —— 呈现侧以「不放行」解挂）。
  {
    const expired: { reason?: string }[] = [];
    const presenter = createShellConfirmPresenter({ present: () => {}, cleanupAfterMs: 60000, env: {}, onExpired: (p) => expired.push(p as { reason?: string }) });
    const turn = new AbortController();
    const ch = createDesktopOperatorChannel({ presenter: presenter.presenter, operatorId: "op", timeoutMs: 60000 });
    const started = ch(req("ls", ["ls"]), { roleId: "A", projectRoot: "/proj", runtime: "pi", signal: turn.signal });
    await new Promise((r) => setTimeout(r, 30));
    turn.abort();
    const res = await started;
    assert.equal(res.outcome, "deny", "轮次中止 ⇒ 呈现侧不放行（deny；旧语义逐字保留）");
    assert.equal(expired[0]?.reason, "本轮已结束、停止或会话已重建，旧 shell 确认失效。", "轮次中止保留原文案（分流不误伤）");
  }
});

test("F-4-T3 诊断补录（opt2）：超时 ⇒ shell-confirm.timeout（含时限）；轮次中止 ⇒ shell-confirm.cancelled——presented 之后的每种去向都可判定", async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ans-f4-diagnostics-"));
  configureDiagnostics({ directory: dir });
  try {
    {
      const presenter = createShellConfirmPresenter({ present: () => {}, cleanupAfterMs: 60000, env: {} });
      const turn = new AbortController();
      const ch = createDesktopOperatorChannel({ presenter: presenter.presenter, operatorId: "op", timeoutMs: 30 });
      await ch(req("ls", ["ls"]), { roleId: "A", projectRoot: "/proj", runtime: "pi", signal: turn.signal });
      turn.abort();
    }
    {
      const presenter = createShellConfirmPresenter({ present: () => {}, cleanupAfterMs: 60000, env: {} });
      const turn = new AbortController();
      const ch = createDesktopOperatorChannel({ presenter: presenter.presenter, operatorId: "op", timeoutMs: 60000 });
      const p = ch(req("ls", ["ls"]), { roleId: "A", projectRoot: "/proj", runtime: "pi", signal: turn.signal });
      await new Promise((r) => setTimeout(r, 20));
      turn.abort();
      await p;
    }
    await flushDiagnostics();
    const files = await fsp.readdir(dir);
    const records = (await Promise.all(files.map((f) => fsp.readFile(path.join(dir, f), "utf8")))).join("").trim().split("\n").map((line) => JSON.parse(line) as { event: string; requestId?: string; durationMs?: number });
    const timeout = records.find((r) => r.event === "shell-confirm.timeout");
    assert.ok(timeout && typeof timeout.requestId === "string", "超时路径有 shell-confirm.timeout 诊断（含 requestId）");
    assert.equal(timeout?.durationMs, 30, "超时时限如实入诊断（durationMs=实际等待时限）");
    const cancelled = records.find((r) => r.event === "shell-confirm.cancelled");
    assert.ok(cancelled && typeof cancelled.requestId === "string", "轮次中止路径有 shell-confirm.cancelled 诊断");
    assert.ok(records.some((r) => r.event === "shell-confirm.presented"), "既有 presented 记录照旧");
  } finally {
    await disposeDiagnostics();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test("F-4-opt1 接线钉与幂等行为：main.ts 在窗口 focus/show 时重推挂起的 shell 确认卡；replayPending 只推仍挂起者", async () => {
  const mainSrc = fs.readFileSync(path.join(APP_DIR, "main.ts"), "utf8");
  // D 批：恢复确认卡已撤除；shell 确认卡的幂等重推保持。
  // 2026-10-31（判拒升级方案 v1.3 §7.2 影响同步，C1 逐条列明）：同一 focus/show 还重推挂起的**升级卡**
  // （同一 `shell:confirm-request` 通道；只重推仍挂起者、不改变判定）——断言相应扩展，既有 shell 卡重推不变。
  assert.ok(/win\.on\("focus", \(\) => \{ shellConfirm\.replayPending\(\); shellEscalation\.replayPending\(\); \}\)/.test(mainSrc), "focus ⇒ 幂等重推挂起的 shell 卡与升级卡（渲染侧丢推的兜底）");
  assert.ok(/win\.on\("show", \(\) => \{ shellConfirm\.replayPending\(\); shellEscalation\.replayPending\(\); \}\)/.test(mainSrc), "show ⇒ 幂等重推挂起的 shell 卡与升级卡");
  assert.ok(mainSrc.includes("shellConfirm.replayPending()"), "复用既有幂等重推入口");
  assert.ok(mainSrc.includes("shellEscalation.replayPending()"), "升级卡复用同一幂等重推口径");
  assert.equal(mainSrc.includes("recoveryConfirm"), false, "D 批恢复确认卡接线不得复活");

  // 行为面：只重推**仍挂起**的项；已决项绝不复活（重推不改判定）。
  const sent: ShellConfirmRequest[] = [];
  const presenter = createShellConfirmPresenter({ present: (r) => sent.push(r), cleanupAfterMs: 60000, env: {} });
  const prompt = req("ls", ["ls"], "/proj");
  const d1 = presenter.presenter.present(prompt, describeShellCommand(prompt));
  void presenter.presenter.present(prompt, describeShellCommand(prompt));
  assert.equal(presenter.replayPending(), 2, "两条挂起都重推");
  presenter.respond({ id: sent[0].id, allow: false });
  assert.deepEqual(await d1, { allow: false });
  assert.equal(presenter.replayPending(), 1, "已决项不再重推（只推仍挂起者）");
  presenter.rejectAllPending("清场");
});

// ————————————————— G-2/W5：恢复确认卡（与 shell 卡共享 pending/replay/expire 通用件） —————————————————
//
// 卡侧语义（渲染侧与通道契约）：**恰 `{allow:true}` 才为真**（其余含缺字段/取消/Esc = 不执行）；幂等 by id；
// **等待不设限**（裁定 4——无任何兜底计时器）；关窗 rejectAllPending / 组合信号中止 = **未获执行**；
// 未知/失效 id → `{ok:false, expired:true}`（绝不当执行）。执行动作本身在 SessionManager（W5 执行桥）。

test("G-2/W5 恢复卡：恰 allow:true 才为真；缺字段/取消 → false；未知 id → expired（未获执行文案）；id 前缀 rp-", async () => {
  const sent: import("../../app/desktop/recovery-channel.ts").RecoveryConfirmRequest[] = [];
  const presenter = createRecoveryConfirmPresenter({ present: (r) => sent.push(r), operatorId: "ops" });
  const requestInput = { roleId: "A", action: "abort-turn" as const, evidence: "role_status：A 已 583s 无 settled", reason: "疑似卡死", projectRoot: "/proj", runtime: "demo" as const, requestedBy: "su", requestedAt: new Date(0).toISOString() };
  const d1 = presenter.present(requestInput, { roleId: "su", projectRoot: "/proj", runtime: "demo" });
  assert.equal(sent.length, 1, "推达渲染侧");
  assert.ok(sent[0].id.startsWith("rp-"), "id 前缀 rp-（卡族标识）");
  assert.equal(sent[0].evidence, requestInput.evidence, "证据逐字透传（不加工、不截断）");
  assert.equal(sent[0].requestedBy, "su", "提议者随带（呈现「由 su 提议」）");
  assert.equal(presenter.pendingCount(), 1);
  assert.deepEqual(presenter.pendingRoles(), new Map([["su", 1]]), "按角色 pending 视图（挂在提议者 su 轮内）");
  assert.equal(presenter.respond({ id: sent[0].id, allow: true }).ok, true, "回包受理");
  assert.equal(await d1, true, "恰 allow:true ⇒ 真（＝执行请求；执行由应用侧做）");
  // 缺字段 / allow:false ⇒ false（「未获执行」方向）。
  const d2 = presenter.present(requestInput);
  assert.equal(presenter.respond({ id: sent[1].id }).ok, true, "缺 allow 字段的回包也受理（行为＝false）");
  assert.equal(await d2, false, "缺字段 → 不执行");
  const d3 = presenter.present(requestInput);
  assert.equal(presenter.respond({ id: sent[2].id, allow: false }).ok, true);
  assert.equal(await d3, false, "拒绝 → 不执行");
  // 未知/失效 id：expired（旧回包绝无执行语义）。
  const exp = presenter.respond({ id: "rp-旧回包", allow: true });
  assert.equal(exp.expired, true, "未知 id → expired");
  assert.ok((exp.error ?? "").includes("未获执行"), "如实文案（未获执行——可让 su 重新提议）");
  assert.equal(presenter.pendingCount(), 0);
});

test("G-2/W5 恢复卡：等待不设限（零计时器）；关窗/中止 = 未获执行；replayPending 只推仍挂起者", async () => {
  const sent: import("../../app/desktop/recovery-channel.ts").RecoveryConfirmRequest[] = [];
  const expired: { reason?: string }[] = [];
  const presenter = createRecoveryConfirmPresenter({ present: (r) => sent.push(r), operatorId: "ops", onExpired: (p) => expired.push(p) });
  const input = { roleId: "A", action: "rebuild-session" as const, evidence: "e", requestedBy: "su" };
  // —— 不设限：实现上无兜底计时器（裁定 4）——借源码钉 + 行为钉（推后挂起数保持，不自动清理）。
  const src = fs.readFileSync(path.join(APP_DIR, "desktop", "recovery-channel.ts"), "utf8");
  assert.ok(/present: \(request, metadata\) => core\.mount\(\(id\) => \(\{ id, \.\.\.request \}\), metadata\), \/\/ \*\*不设限\*\*/.test(src), "零计时器：mount 不带 cleanupAfterMs（等待客户不设限，裁定 4）");
  const d1 = presenter.present(input);
  assert.equal(presenter.pendingCount(), 1, "推后保持挂起（无超时清理）");
  assert.equal(presenter.replayPending(), 1, "重推仍挂起者（focus/show/recovery-ready 先例）");
  assert.equal(sent.length, 2, "重推 = 同一请求再推一次");
  // —— 组合信号中止（su 轮次停止/会话重建）⇒ 未获执行 + 如实失效通知。
  const ac = new AbortController();
  const d2 = presenter.present(input, { roleId: "su", projectRoot: "/proj", signal: ac.signal });
  ac.abort(new Error("turn aborted"));
  assert.equal(await d2, false, "轮次中止 ⇒ 未获执行（fail-closed）");
  assert.equal(expired.length, 1, "失效如实通知");
  assert.ok((expired[0].reason ?? "").includes("未获执行") || (expired[0].reason ?? "").includes("失效"), "失效原因如实");
  // —— 关窗 rejectAllPending ⇒ 全部未获执行。
  const d3 = presenter.present(input);
  presenter.rejectAllPending("窗口已关闭，未获执行（fail-closed）");
  assert.equal(await d3, false, "关窗 ⇒ 未获执行");
  assert.equal(presenter.pendingCount(), 0, "关窗后无挂起残留");
  assert.equal(await d1, false, "先前挂起项同样未获执行");
  assert.equal(presenter.respond({ id: sent[0].id, allow: true }).expired, true, "关窗后迟到回包 → expired（绝不当执行）");
});

test("G-2/W5 shell 卡按角色 pending 视图（W1 依赖项）：metadata.roleId 聚合；无 metadata 不计角色", () => {
  const sent: ShellConfirmRequest[] = [];
  const p = createShellConfirmPresenter({ present: (r) => sent.push(r), cleanupAfterMs: 60000, env: {} });
  const prompt = req("ls", ["ls"], "/proj");
  void p.presenter.present(prompt, describeShellCommand(prompt), { roleId: "A", projectRoot: "/proj", runtime: "pi", signal: new AbortController().signal });
  void p.presenter.present(prompt, describeShellCommand(prompt), { roleId: "A", projectRoot: "/proj", runtime: "pi", signal: new AbortController().signal });
  void p.presenter.present(prompt, describeShellCommand(prompt), { roleId: "B", projectRoot: "/proj", runtime: "pi", signal: new AbortController().signal });
  assert.deepEqual(p.pendingRoles(), new Map([["A", 2], ["B", 1]]), "按角色聚合（看护「正确等待不报」排除数据面）");
  assert.equal(p.pendingCount(), 3);
  p.rejectAllPending("清场");
  assert.equal(p.pendingRoles().size, 0, "清场后视图清空");
});

// ————————————————— 2026-10-17「替我审」三态映射（PM 评审 §5.2/§6.5/§8.3/§8.4/§10.4） —————————————————
//
// 纪律：通道**不做命令分类**——这里用**桩 judge**（绝不调真实模型）验证「开关 → 调用 → 三态映射」。
// 结果行是 allow 的放行条件（row-failed ⇒ manual）；deny 档放行只打标记，不转换。

function judgeMetadata(overrides: Partial<DesktopOperatorMetadata> = {}): DesktopOperatorMetadata {
  return {
    roleId: "A",
    projectRoot: "/proj",
    runtime: "claude",
    signal: new AbortController().signal,
    ...overrides,
  };
}

function judgeStub(outcome: ShellJudgeOutcome, seen?: ShellJudgeRequest[]): ShellJudgeFn {
  return async (input) => {
    seen?.push(input);
    return outcome;
  };
}

test("isolated npm scope reaches the existing presenter and judge without changing a refusal", async () => {
  const stagingDirectory = "D:/proj/.ans/acceptance-npm-Abc123";
  const acceptanceEnvironmentScope: AcceptanceEnvironmentReviewScope = {
    kind: "application-isolated-npm-restore", projectRoot: "D:/proj", stagingDirectory, stagingIdentity: { dev: "123", ino: "456" },
    publishDirectory: "D:/proj/node_modules", instanceId: "workflow", flowId: "flow", stepId: "environment", attempt: 1,
    taskId: "task", roleId: "maintainer", turnId: "turn", toolCallId: "call-1", effectKey: "install",
    candidateOid: "a".repeat(40), criteriaSha256: "b".repeat(64), manifestSha256: "c".repeat(64), lockSha256: "d".repeat(64),
  };
  const raw = `npm ci --ignore-scripts --prefix=${stagingDirectory}`;
  const ordinary = req(raw, ["npm", "ci", "--ignore-scripts", `--prefix=${stagingDirectory}`], stagingDirectory, "Review");
  const prompt = { ...ordinary, acceptanceEnvironmentScope };
  const display = describeShellCommand(prompt);
  const card = buildShellConfirmRequest("scope", display);
  assert.equal(card.command, raw);
  assert.equal(card.reasonRaw, "Review");
  assert.equal(card.cwd, stagingDirectory);
  assert.deepEqual(card.acceptanceEnvironmentScope, acceptanceEnvironmentScope);
  assert.ok(card.reasonPlain.includes(stagingDirectory) && card.reasonPlain.includes(acceptanceEnvironmentScope.publishDirectory));
  assert.ok(card.reasonPlain.includes("123/456") && card.reasonPlain.includes("npm ci"));
  assert.ok(display.text.includes(acceptanceEnvironmentScope.publishDirectory));
  assert.equal(buildShellConfirmRequest("ordinary", describeShellCommand(ordinary)).acceptanceEnvironmentScope, undefined);

  const manual = createDesktopOperatorChannel({ operatorId: "human", presenter: {
    async present(_prompt, shown) {
      assert.deepEqual(shown.acceptanceEnvironmentScope, acceptanceEnvironmentScope);
      return { allow: false, note: "Explicit refusal" };
    },
  } });
  assert.deepEqual(await manual(prompt), { outcome: "deny", operatorId: "human", reason: "Explicit refusal" });
  const observed: ShellJudgeRequest[] = [];
  const automated = createDesktopOperatorChannel({ operatorId: "automation", judge: { isEnabled: () => true },
    presenter: { async present() { assert.fail("a refusal must not open an alternate approval path"); } } });
  const judge = judgeStub({ verdict: "deny", reason: "Explicit refusal", reasonCode: "no-alternative" }, observed);
  assert.equal((await automated(prompt, judgeMetadata({ judge }))).outcome, "deny");
  assert.equal((await automated(ordinary, judgeMetadata({ judge }))).outcome, "deny");
  assert.equal(observed[0]?.command, raw);
  assert.deepEqual(observed[0]?.argv, ordinary.argv);
  assert.deepEqual(observed[0]?.acceptanceEnvironmentScope, acceptanceEnvironmentScope);
  assert.equal(observed[1]?.acceptanceEnvironmentScope, undefined);
});

test("a frozen acceptance workspace scope cannot request desktop preview approval", async () => {
  const projectRoot = "D:/proj";
  const workspaceDirectory = projectRoot + "/.ans/acceptance-runs/task";
  const acceptanceWorkspaceScope: AcceptanceWorkspaceReviewScope = {
    kind: "application-isolated-acceptance-workspace", operation: "static", projectRoot, workspaceDirectory,
    workspaceIdentity: { dev: "123", ino: "456" }, inputDirectory: workspaceDirectory + "/input",
    outputDirectory: workspaceDirectory + "/output", evidenceDirectory: workspaceDirectory + "/evidence",
    launcherPath: workspaceDirectory + "/build.mjs", launcherSha256: "d".repeat(64),
    instanceId: "workflow", flowId: "flow", stepId: "assessment", attempt: 1, taskId: "task",
    roleId: "verifier", turnId: "turn", toolCallId: "tool", effectKey: "effect", candidateOid: "a".repeat(40),
    criteriaSha256: "b".repeat(64), previewLoopback: true, previewTtlMs: 600_000,
  };
  const argv = ["node", acceptanceWorkspaceScope.launcherPath];
  const raw = argv.join(" ");
  const prompt = { ...req(raw, argv, acceptanceWorkspaceScope.inputDirectory, "Review"), acceptanceWorkspaceScope };
  const channel = createDesktopOperatorChannel({ operatorId: "human", presenter: {
    async present() { assert.fail("retired approval must never open a shell card"); },
  } });
  assert.equal((await channel(prompt)).outcome, "unavailable");
  const automated = createDesktopOperatorChannel({ operatorId: "automation", judge: { isEnabled: () => true },
    presenter: { async present() { assert.fail("retired approval must not fall back to a shell card"); } } });
  const observed: ShellJudgeRequest[] = [];
  const judge = judgeStub({ verdict: "allow", reason: "Must not be reached", reasonCode: "allow" }, observed);
  assert.equal((await automated(prompt, judgeMetadata({ judge }))).outcome, "unavailable");
  assert.deepEqual(observed, []);
});

test("替我审·开关关：不调 judge，presenter 原路径逐字不变（默认手动）", async () => {
  let judgeCalls = 0;
  let presented = 0;
  const ch = createDesktopOperatorChannel({
    presenter: { async present() { presented += 1; return { allow: true }; } },
    operatorId: "alice",
    judge: { isEnabled: () => false },
    emitJudgeResult: () => { throw new Error("开关关时不该发结果行"); },
  });
  const res = await ch(req("ls", ["ls"]), judgeMetadata({ judge: async () => { judgeCalls += 1; return { verdict: "allow", reason: "x", reasonCode: "necessary" }; } }));
  assert.deepEqual(res, { outcome: "allow", operatorId: "alice" }, "开关关 ⇒ 原人工放行");
  assert.equal(judgeCalls, 0, "开关关绝不调用判断");
  assert.equal(presented, 1, "走原确认卡");
});

test("替我审·开关开 + manualOnly（不透明执行类）：判断 agent 不代批，强制客户本人确认（Q1 A）", async () => {
  let judgeCalls = 0;
  let presented = 0;
  const ch = createDesktopOperatorChannel({
    presenter: { async present() { presented += 1; return { allow: false, note: "客户本人拒绝" }; } },
    operatorId: "alice",
    judge: { isEnabled: () => true },
    emitJudgeResult: () => { throw new Error("manualOnly 不该发 judge 结果行"); },
  });
  const prompt = { ...req("node docs/scheduling/copy.mjs", ["node", "docs/scheduling/copy.mjs"]), manualOnly: true as const };
  const res = await ch(prompt, judgeMetadata({ judge: async () => { judgeCalls += 1; return { verdict: "allow", reason: "x", reasonCode: "necessary" }; } }));
  assert.equal((res as { reason?: string }).reason, "客户本人拒绝");
  assert.equal(judgeCalls, 0, "manualOnly ⇒ 绝不调用判断 agent");
  assert.equal(presented, 1, "manualOnly ⇒ 必走客户确认卡");
});

test("替我审·无 metadata.judge：不调判断，原 present 路径", async () => {
  let presented = 0;
  const ch = createDesktopOperatorChannel({
    presenter: { async present() { presented += 1; return { allow: false, note: "人工拒绝" }; } },
    operatorId: "bob",
    judge: { isEnabled: () => true },
  });
  const res = await ch(req("ls", ["ls"]), judgeMetadata());
  assert.equal(res.outcome, "deny");
  assert.equal((res as { reason?: string }).reason, "人工拒绝");
  assert.equal(presented, 1);
});

test("替我审·signal 已中止：不调判断，原 present 路径（交回既有中止路径）", async () => {
  let judgeCalls = 0;
  let presented = 0;
  const ac = new AbortController();
  ac.abort();
  const ch = createDesktopOperatorChannel({
    presenter: { async present() { presented += 1; return { allow: true }; } },
    operatorId: "carol",
    judge: { isEnabled: () => true },
  });
  const res = await ch(req("ls", ["ls"]), judgeMetadata({ signal: ac.signal, judge: async () => { judgeCalls += 1; return { verdict: "allow", reason: "x", reasonCode: "necessary" }; } }));
  assert.equal(res.outcome, "allow");
  assert.equal(judgeCalls, 0, "已中止 ⇒ 不发起判断");
  assert.equal(presented, 1);
});

test("替我审·allow：请求字段完整、先发结果行，返回 allow + operatorId=judge:<engine> + 审计 judge", async () => {
  const seen: ShellJudgeRequest[] = [];
  const emitted: ShellJudgeResultPayload[] = [];
  let presented = 0;
  const ch = createDesktopOperatorChannel({
    presenter: { async present() { presented += 1; return { allow: false }; } },
    operatorId: "alice",
    judge: { isEnabled: () => true },
    emitJudgeResult: (payload) => emitted.push(payload),
  });
  const res = await ch(
    req("ls -la", ["ls", "-la"], "/proj", "pm 拿不准"),
    judgeMetadata({
      runtime: "pi",
      turnText: "当前轮任务：检查目录",
      judge: judgeStub(
        { verdict: "allow", reason: "只读列目录", reasonCode: "necessary", model: "test-model" },
        seen,
      ),
    }),
  );
  assert.equal(seen.length, 1, "判断被调用一次");
  assert.deepEqual(seen[0], {
    command: "ls -la",
    argv: ["ls", "-la"],
    cwd: "/proj",
    toolCallId: "call-1",
    roleId: "A",
    projectRoot: "/proj",
    runtime: "pi",
    policy: "project",
    tier: null,
    reason: "pm 拿不准",
    turnText: "当前轮任务：检查目录",
  }, "判断入参来自会话闭包（roleId/projectRoot/runtime + 本轮 turnText）");
  assert.equal(emitted.length, 1, "先发结果行");
  assert.equal(emitted[0].verdict, "allow");
  assert.equal(emitted[0].operator, "judge:pi");
  assert.equal(emitted[0].engine, "pi");
  assert.equal(emitted[0].model, "test-model");
  assert.equal(emitted[0].reasonCode, "necessary");
  assert.equal(emitted[0].toolCallId, "call-1");
  assert.equal(emitted[0].summary, shellIntentSummary("ls -la"));
  assert.equal(emitted[0].policy, "project");
  assert.equal(emitted[0].tier, null);
  assert.equal(res.outcome, "allow", "判断放行");
  assert.equal((res as { operatorId?: string }).operatorId, "judge:pi");
  const audit = (res as { judge?: { engine: string; verdict: string; reasonCode: string; model?: string } }).judge;
  assert.equal(audit?.engine, "pi");
  assert.equal(audit?.verdict, "allow");
  assert.equal(audit?.reasonCode, "necessary");
  assert.equal(audit?.model, "test-model");
  assert.equal(presented, 0, "allow 不弹卡");
});

test("替我审·allow 但结果行投达失败 ⇒ 按拒绝处理（row-failed），不弹卡；审计保留 row-failed 与模型 allow 事实", async () => {
  let presented = 0;
  const ch = createDesktopOperatorChannel({
    presenter: {
      async present() {
        presented += 1;
        return { allow: true };
      },
    },
    operatorId: "alice",
    judge: { isEnabled: () => true },
    emitJudgeResult: () => { throw new Error("窗口已关闭"); },
  });
  const res = await ch(req("ls", ["ls"]), judgeMetadata({ judge: judgeStub({ verdict: "allow", reason: "必要", reasonCode: "necessary" }) }));
  assert.equal(presented, 0, "结果行投达失败不再回落人工确认卡（2026-10-19 客户裁定）");
  assert.equal(res.outcome, "deny", "结果行是放行条件 ⇒ 投达失败按拒绝处理（fail-closed）");
  assert.equal((res as { operatorId?: string }).operatorId, "judge:claude", "拒绝归因判断通道（不是人工手批）");
  const reason = (res as { reason?: string }).reason ?? "";
  assert.match(reason, /审查结果投达失败/, "理由明确「审查结果投达失败」");
  assert.ok(reason.includes("窗口已关闭"), "理由带投达失败详情");
  assert.equal(reason.includes("已转你手动确认"), false, "不再说「已转你手动确认」");
  const audit = (res as { judge?: ShellJudgeAuditWithManual }).judge;
  assert.equal(audit?.verdict, "deny", "通道最终处置是拒绝");
  assert.equal(audit?.modelVerdict, "allow", "保留模型原始裁决 allow（不伪装成模型主动 deny）");
  assert.equal(audit?.reasonCode, "row-failed", "审计保留 row-failed 原因码");
  assert.equal(audit?.manualAsDeny, true, "带 manualAsDeny 标记");
});

test("替我审·deny：不调用 presenter；结果行投达 + 格式化原因（说明/原因/替代方案/出路）", async () => {
  const emitted: ShellJudgeResultPayload[] = [];
  let presented = 0;
  const ch = createDesktopOperatorChannel({
    presenter: { async present() { presented += 1; return { allow: true }; } },
    operatorId: "alice",
    judge: { isEnabled: () => true },
    emitJudgeResult: (payload) => emitted.push(payload),
  });
  const outcome: ShellJudgeOutcome = {
    verdict: "deny",
    reasonCode: "safer-alternative",
    reason: "该命令会改写工作区",
    customerMessage: "这条命令会改文件，先看只读结果。",
    alternative: { kind: "command", value: "git status" },
  };
  const res = await ch(req("git checkout .", ["git", "checkout", "."]), judgeMetadata({ runtime: "codex", judge: judgeStub(outcome) }));
  assert.equal(presented, 0, "deny 绝不弹卡");
  assert.equal(emitted.length, 1, "deny 也发结果行");
  assert.equal(emitted[0].verdict, "deny");
  assert.equal(emitted[0].operator, "judge:codex");
  assert.equal(emitted[0].customerMessage, "这条命令会改文件，先看只读结果。");
  assert.equal(res.outcome, "deny");
  assert.equal((res as { operatorId?: string }).operatorId, "judge:codex");
  const reason = (res as { reason?: string }).reason ?? "";
  assert.match(reason, /自动代理未放行该命令/);
  assert.match(reason, /请向客户说明：这条命令会改文件/);
  assert.match(reason, /原因：该命令会改写工作区/);
  assert.match(reason, /替代方案（command）：git status/);
  assert.match(reason, /关闭「替我审批」后重试/);
  const audit = (res as { judge?: { verdict: string; reasonCode: string; customerMessage?: string } }).judge;
  assert.equal(audit?.verdict, "deny");
  assert.equal(audit?.reasonCode, "safer-alternative");
  assert.equal(audit?.customerMessage, "这条命令会改文件，先看只读结果。");
});

test("替我审·deny 结果行投达失败 ⇒ 仍 deny（拒绝是安全方向），只记诊断、不弹卡", async () => {
  let presented = 0;
  const ch = createDesktopOperatorChannel({
    presenter: { async present() { presented += 1; return { allow: true }; } },
    operatorId: "alice",
    judge: { isEnabled: () => true },
    emitJudgeResult: () => { throw new Error("窗口已关闭"); },
  });
  const res = await ch(req("rm -rf x", ["rm", "-rf", "x"]), judgeMetadata({ judge: judgeStub({ verdict: "deny", reason: "危险", reasonCode: "no-alternative" }) }));
  assert.equal(res.outcome, "deny", "结果行投达失败不翻转 deny");
  assert.equal((res as { operatorId?: string }).operatorId, "judge:claude");
  assert.equal(presented, 0, "仍不弹卡");
});

test("替我审·manual（context-too-large/budget/timeout）⇒ presenter 零调用、按 deny 处理；理由含具体人话，审计保留 manual 事实", async () => {
  // 2026-10-19 客户裁定：「审查只有同意和拒绝，不需要我来同意，拒绝要给理由。」判断 agent 是唯一审查者，
  // manual 不再弹客户确认卡；按拒绝处理（fail-closed），理由复用既有 reasonCode → 人话映射。
  const cases = [
    {
      reasonCode: "context-too-large",
      raw: "命令或参数超出判断上限（命令 >16KB 或 argv >256 项），已转手动确认。",
      expect: ["命令或上下文过大", "无法完成自动审查", "已拒绝", "落盘脚本或拆分命令"],
    },
    {
      reasonCode: "budget",
      raw: "读取预算已用尽，已转手动确认。",
      expect: ["读取预算已用尽", "无法完成自动审查", "已拒绝"],
    },
    {
      reasonCode: "timeout",
      raw: "判断超时（>135s），已转手动确认。",
      expect: ["判断超时", "无法完成自动审查", "已拒绝"],
    },
  ] as const;
  for (const c of cases) {
    let presented = 0;
    let emitted = 0;
    const ch = createDesktopOperatorChannel({
      presenter: {
        async present() {
          presented += 1;
          return { allow: true };
        },
      },
      operatorId: "alice",
      judge: { isEnabled: () => true },
      emitJudgeResult: () => {
        emitted += 1;
        throw new Error("manual 不该发结果行");
      },
    });
    const res = await ch(
      req("node -e x", ["node", "-e", "x"]),
      judgeMetadata({ runtime: "claude", judge: judgeStub({ verdict: "manual", reasonCode: c.reasonCode, reason: c.raw }) }),
    );
    assert.equal(presented, 0, `${c.reasonCode}: 不弹客户确认卡（presenter 零调用）`);
    assert.equal(emitted, 0, `${c.reasonCode}: manual 不产生结果行`);
    assert.equal(res.outcome, "deny", `${c.reasonCode}: 按拒绝处理`);
    assert.equal((res as { operatorId?: string }).operatorId, "judge:claude", `${c.reasonCode}: 归因 judge:<engine>`);
    const reason = (res as { reason?: string }).reason ?? "";
    for (const part of c.expect) {
      assert.ok(reason.includes(part), `${c.reasonCode}: 理由含「${part}」（实际：${reason}）`);
    }
    assert.equal(reason.includes("已转你手动确认"), false, `${c.reasonCode}: 不再说「已转你手动确认」`);
    const audit = (res as { judge?: ShellJudgeAuditWithManual }).judge;
    assert.equal(audit?.verdict, "deny", `${c.reasonCode}: 通道最终处置是拒绝`);
    assert.equal(audit?.modelVerdict, "manual", `${c.reasonCode}: 保留 manual 事实（不伪装成模型主动 deny）`);
    assert.equal(audit?.reasonCode, c.reasonCode, `${c.reasonCode}: 审计保留原 reasonCode`);
    assert.equal(audit?.manualAsDeny, true, `${c.reasonCode}: 带 manualAsDeny 标记`);
  }
});

// 2026-10-31（shell 判拒升级方案 v1.3 §4.6/AC-18/AC-19）：`manual/retry-capped` 仍按拒绝处理（不弹卡、
// 不产生 manual 结果行），但**判拒事实可申请**：审计带 `manualAsDeny`/`modelVerdict:"manual"`/原 reasonCode；
// 回执出路改为「可申请客户确认 + 关闭开关兜底」（i18n `main.operator.manualDenyAdvice.retryCapped`，A3 冻结）。
test("替我审·manual/retry-capped ⇒ 仍拒绝不弹卡；审计保留 manual 事实；回执给出申请客户确认的新出路", async () => {
  let presented = 0;
  let emitted = 0;
  const ch = createDesktopOperatorChannel({
    presenter: { async present() { presented += 1; return { allow: true }; } },
    operatorId: "alice",
    judge: { isEnabled: () => true },
    emitJudgeResult: () => {
      emitted += 1;
      throw new Error("retry-capped 不该发结果行");
    },
  });
  const res = await ch(
    req("node -e x", ["node", "-e", "x"]),
    judgeMetadata({ runtime: "claude", judge: judgeStub({ verdict: "manual", reasonCode: "retry-capped", reason: "同类命令连续被拒，已达重试上限" }) }),
  );
  assert.equal(presented, 0, "retry-capped 仍按拒绝处理——不弹客户确认卡（2026-10-19 裁定不变）");
  assert.equal(emitted, 0, "manual 不产生结果行");
  assert.equal(res.outcome, "deny", "按拒绝处理");
  assert.equal((res as { operatorId?: string }).operatorId, "judge:claude", "归因 judge:<engine>");
  const reason = (res as { reason?: string }).reason ?? "";
  assert.ok(reason.includes("request_shell_escalation"), "回执给出「可调用 request_shell_escalation 申请客户确认」的新出路");
  assert.ok(reason.includes("关闭「替我审批」后重试"), "保留「关闭『替我审批』后重试」兜底");
  assert.ok(reason.includes("每会话一次"), "说明每会话一次（防止反复打扰）");
  assert.equal(reason.includes("已转你手动确认"), false, "不再说「已转你手动确认」");
  const audit = (res as { judge?: ShellJudgeAuditWithManual }).judge;
  assert.equal(audit?.verdict, "deny", "通道最终处置是拒绝");
  assert.equal(audit?.modelVerdict, "manual", "保留模型原始事实 manual（不伪装成模型主动 deny）");
  assert.equal(audit?.reasonCode, "retry-capped", "审计保留 retry-capped 原因码（资格判断依据）");
  assert.equal(audit?.manualAsDeny, true, "带 manualAsDeny 标记（可申请事实随判拒审计传出）");
});

test("替我审·manual ⇒ deny 诊断保留原 reasonCode 与 manual 事实（不写模型主动 allow/deny 的 decision 诊断）", async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ans-shell-judge-manual-"));
  configureDiagnostics({ directory: dir });
  try {
    const ch = createDesktopOperatorChannel({
      presenter: { async present() { throw new Error("manual 不该弹卡"); } },
      operatorId: "alice",
      judge: { isEnabled: () => true },
      emitJudgeResult: () => { throw new Error("manual 不该发结果行"); },
    });
    const res = await ch(
      req("node -e x", ["node", "-e", "x"]),
      judgeMetadata({ runtime: "claude", judge: judgeStub({ verdict: "manual", reasonCode: "context-too-large", reason: "命令或参数超出判断上限…" }) }),
    );
    assert.equal(res.outcome, "deny");
    await flushDiagnostics();
    const files = await fsp.readdir(dir);
    const records = (await Promise.all(files.map((f) => fsp.readFile(path.join(dir, f), "utf8"))))
      .join("")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    const denied = records.find((record) => record.event === "shell-judge.manual.denied");
    assert.ok(denied, "manual→deny 写 shell-judge.manual.denied 诊断");
    assert.equal(denied?.outcome, "manual", "诊断保留 manual 事实");
    assert.equal(denied?.reasonCode, "context-too-large", "诊断保留原 reasonCode");
    assert.equal(denied?.decision, "project:null:manual", "诊断保留 policy/tier 与 manual 裁决");
    assert.equal(
      records.some((record) => record.event === "shell-judge.decision"),
      false,
      "不伪装成模型主动 allow/deny 的 decision 诊断",
    );
  } finally {
    await disposeDiagnostics();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test("替我审·read-denied ⇒ 拒绝理由带出具体路径；无记录如实说明；超长仍限 200（客户反馈 2026-10-18 口径保留）", async () => {
  const run = async (reason?: string): Promise<string> => {
    let presented = 0;
    const ch = createDesktopOperatorChannel({
      presenter: { async present() { presented += 1; return { allow: true }; } },
      operatorId: "frank",
      judge: { isEnabled: () => true },
      emitJudgeResult: () => { throw new Error("manual 不该发结果行"); },
    });
    const outcome: ShellJudgeOutcome = reason === undefined
      ? { verdict: "manual", reasonCode: "read-denied" }
      : { verdict: "manual", reasonCode: "read-denied", reason };
    const res = await ch(req("ls", ["ls"]), judgeMetadata({ judge: judgeStub(outcome) }));
    assert.equal(presented, 0, "read-denied 不弹卡");
    assert.equal(res.outcome, "deny", "read-denied 按拒绝处理");
    return (res as { reason?: string }).reason ?? "";
  };

  // ①带具体路径：原样带出冒号后的内容（去尾），不再丢成笼统一句。
  const concrete = "判断读取被拒：.ans/sessions/x.json（应用私有数据，判断侧不开放）、src/foo.txt（敏感文件），无法保证无损判断，已转手动确认。";
  assert.equal(
    await run(concrete),
    "读取被拒：.ans/sessions/x.json（应用私有数据，判断侧不开放）、src/foo.txt（敏感文件），无法保证无损判断，无法完成自动审查，已拒绝；请缩小读取范围或改用落盘脚本后重试。",
  );

  // ②无 reason / 不符合约定前缀：如实说明「未记录具体路径」。
  const fallback = "所需项目文件无法读取（未记录具体路径），无法完成自动审查，已拒绝；请缩小读取范围或改用落盘脚本后重试。";
  assert.equal(await run(undefined), fallback, "无 reason 不再只说笼统一句");
  assert.equal(
    await run("判断读取被拒（敏感文件/越界/二进制），无法保证无损判断，已转手动确认。"),
    fallback,
    "无约定前缀（旧式 reason）回落兜底",
  );

  // ③超长：映射输出仍限 200 码点，前缀保留、尾部截断。
  const reason = await run(`判断读取被拒：${"长".repeat(300)}，无法保证无损判断，已转手动确认。`);
  const head = "读取被拒：";
  const mapped = reason.slice(head.length, reason.indexOf("，无法完成自动审查"));
  assert.equal(Array.from(mapped).length, 195, "映射输出限 200 码点（含「读取被拒：」前缀）");
  assert.equal(mapped, "长".repeat(195), "超长截断且保留前缀");
});

test("替我审·manual ⇒ deny 理由尾部标点归一（不出现「。；」/「。。」）", async () => {
  for (const suffix of ["。", "；", "."]) {
    let presented = 0;
    const ch = createDesktopOperatorChannel({
      presenter: { async present() { presented += 1; return { allow: true }; } },
      operatorId: "gina",
      judge: { isEnabled: () => true },
      emitJudgeResult: () => { throw new Error("manual 不该发结果行"); },
    });
    const res = await ch(
      req("ls", ["ls"]),
      judgeMetadata({ judge: judgeStub({ verdict: "manual", reasonCode: "driver-manual", reason: `按 fail-closed 回落客户${suffix}` }) }),
    );
    assert.equal(presented, 0, "manual 不弹卡");
    assert.equal(res.outcome, "deny");
    const reason = (res as { reason?: string }).reason ?? "";
    assert.equal(
      reason,
      "按 fail-closed 回落客户，无法完成自动审查，已拒绝；请重试，如持续失败请关闭「替我审批」后手动确认。",
      `尾部 ${suffix} 归一（只去一个标点）`,
    );
    assert.ok(!reason.includes("。；") && !reason.includes("。。"), "不出现重复标点");
  }
});

test("替我审·独立超时：judge 不返回 ⇒ manual/timeout 按拒绝处理（不占用确认超时、不弹卡）", async () => {
  let presented = 0;
  const ch = createDesktopOperatorChannel({
    presenter: { async present() { presented += 1; return { allow: true }; } },
    operatorId: "eve",
    judge: { isEnabled: () => true, timeoutMs: 25 },
  });
  const hangingJudge: ShellJudgeFn = (_input, signal) => new Promise((_resolve, reject) => {
    signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
  });
  const startedAt = Date.now();
  const res = await ch(req("ls", ["ls"]), judgeMetadata({ judge: hangingJudge }));
  assert.ok(Date.now() - startedAt < 2000, "判断超时应独立生效（不等确认超时）");
  assert.equal(presented, 0, "判断超时不弹卡");
  assert.equal(res.outcome, "deny", "超时 = 拒绝（fail-closed）");
  const reason = (res as { reason?: string }).reason ?? "";
  assert.match(reason, /判断超时/);
  assert.match(reason, /无法完成自动审查，已拒绝/);
  const audit = (res as { judge?: ShellJudgeAuditWithManual }).judge;
  assert.equal(audit?.modelVerdict, "manual", "保留 manual 事实");
  assert.equal(audit?.reasonCode, "timeout", "审计保留 timeout reasonCode");
});

test("替我审·通道超时同步：默认 135s（driver 120s+15s），env 派生/非法回 135s；确认超时仍 120s", () => {
  assert.equal(DEFAULT_SHELL_JUDGE_CHANNEL_TIMEOUT_MS, 135_000);
  assert.equal(SHELL_JUDGE_TIMEOUT_ENV, "ANS_SHELL_JUDGE_TIMEOUT_MS");
  assert.equal(resolveShellJudgeChannelTimeoutMs(undefined, {}), 135_000, "缺省 135s");
  assert.equal(
    resolveShellJudgeChannelTimeoutMs(undefined, { ANS_SHELL_JUDGE_TIMEOUT_MS: "120000" }),
    135_000,
    "driver 120s ⇒ 通道 135s（不会先杀 driver）",
  );
  assert.equal(resolveShellJudgeChannelTimeoutMs(undefined, { ANS_SHELL_JUDGE_TIMEOUT_MS: "60000" }), 75_000, "env 覆盖 +15s");
  for (const bad of ["abc", "0", "-1", "1.5", "", " "]) {
    assert.equal(
      resolveShellJudgeChannelTimeoutMs(undefined, { ANS_SHELL_JUDGE_TIMEOUT_MS: bad }),
      135_000,
      `非法 env 回 135s：${JSON.stringify(bad)}`,
    );
  }
  assert.equal(resolveShellJudgeChannelTimeoutMs(25, {}), 25, "显式 timeoutMs 原样使用（测试/宿主）");
  assert.equal(DEFAULT_OPERATOR_CONFIRM_TIMEOUT_MS, 120_000, "确认卡等待超时不变");
});

test("替我审·deny 档：judge 放行**不转换**——outcome 仍 allow，只按 tier 置 hardDenyOverride/label（客户 D1）", async () => {
  const seen: ShellJudgeRequest[] = [];
  const emitted: ShellJudgeResultPayload[] = [];
  const ch = createDesktopOperatorChannel({
    presenter: { async present() { throw new Error("deny 档放行不该弹卡"); } },
    operatorId: "alice",
    judge: { isEnabled: () => true },
    emitJudgeResult: (payload) => emitted.push(payload),
  });
  // 桩 judge **故意不**自己设置 hardDenyOverride——通道必须按请求 tier 置（不依赖驱动侧实现）。
  const res = await ch(
    req("git reset --hard", ["git", "reset", "--hard"], "/proj", "su-审批档[deny] 硬拒类"),
    judgeMetadata({ runtime: "claude", judge: judgeStub({ verdict: "allow", reason: "客户明确要求回滚", reasonCode: "necessary" }, seen) }),
  );
  assert.equal(seen[0].tier, "deny", "tier 来自请求（su 审批档原因前缀）");
  assert.equal(seen[0].policy, "su-approval");
  assert.equal(res.outcome, "allow", "照常放行——没有 hard-floor 转换/拦截");
  assert.equal((res as { operatorId?: string }).operatorId, "judge:claude");
  const audit = (res as { judge?: { tier?: string; hardDenyOverride?: true; label?: string } }).judge;
  assert.equal(audit?.tier, "deny");
  assert.equal(audit?.hardDenyOverride, true);
  assert.equal(audit?.label, "deny 档 · judge 放行");
  assert.equal(emitted[0].tier, "deny");
  assert.equal(emitted[0].hardDenyOverride, true);
  assert.equal(emitted[0].label, "deny 档 · judge 放行");
});

test("替我审·deny 档也进入 judge（第一层规则不拒绝）：judge deny ⇒ 0 卡、审计保留 tier 与 judge 结论", async () => {
  const seen: ShellJudgeRequest[] = [];
  let presented = 0;
  const ch = createDesktopOperatorChannel({
    presenter: { async present() { presented += 1; return { allow: false }; } },
    operatorId: "alice",
    judge: { isEnabled: () => true },
    emitJudgeResult: () => {},
  });
  const res = await ch(
    req("git reset --hard", ["git", "reset", "--hard"], "/proj", "su-审批档[deny] 硬拒类"),
    judgeMetadata({ runtime: "claude", judge: judgeStub({ verdict: "deny", reason: "会改写工作区", reasonCode: "dangerous" }, seen) }),
  );
  assert.equal(seen.length, 1, "deny 档不得被规则短路——必须进入判断 agent");
  assert.equal(seen[0].tier, "deny", "c 规则判定随请求进入 judge");
  assert.equal(seen[0].policy, "su-approval");
  assert.equal(res.outcome, "deny", "judge 拒绝 ⇒ 不执行");
  assert.equal(presented, 0, "judge 已给出结论 ⇒ 0 卡");
  const audit = (res as { judge?: { verdict?: string; tier?: string; reasonCode?: string } }).judge;
  assert.equal(audit?.verdict, "deny", "审计保留 judge 结论");
  assert.equal(audit?.tier, "deny", "审计保留 c 规则判定");
  assert.equal(audit?.reasonCode, "dangerous");
});

test("替我审·项目角色 deny 类命令也进入 judge（规则不拒绝）：policy=project、judge 结论 0 卡", async () => {
  const seen: ShellJudgeRequest[] = [];
  let presented = 0;
  const ch = createDesktopOperatorChannel({
    presenter: { async present() { presented += 1; return { allow: false }; } },
    operatorId: "alice",
    judge: { isEnabled: () => true },
    emitJudgeResult: () => {},
  });
  const res = await ch(
    req("git reset --hard", ["git", "reset", "--hard"], "/proj", "deny 类：会改写工作区"),
    judgeMetadata({ runtime: "claude", judge: judgeStub({ verdict: "deny", reason: "会改写工作区", reasonCode: "dangerous" }, seen) }),
  );
  assert.equal(seen.length, 1, "项目角色 deny 类不得被规则短路——必须进入判断 agent");
  assert.equal(seen[0].policy, "project");
  assert.equal(res.outcome, "deny");
  assert.equal(presented, 0, "judge 已拒绝 ⇒ 0 卡");
});

test("承接 2026-10-18 裁定：shell-judge.decision 诊断保留 c 规则判定（policy/tier）与 judge 结论", async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ans-shell-judge-diag-"));
  configureDiagnostics({ directory: dir });
  try {
    const ch = createDesktopOperatorChannel({
      presenter: { async present() { throw new Error("judge 已拒绝，不该弹卡"); } },
      operatorId: "alice",
      judge: { isEnabled: () => true },
      emitJudgeResult: () => {},
    });
    await ch(
      req("git reset --hard", ["git", "reset", "--hard"], "/proj", "su-审批档[deny] 硬拒类"),
      judgeMetadata({ runtime: "claude", judge: judgeStub({ verdict: "deny", reason: "会改写工作区", reasonCode: "dangerous" }) }),
    );
    await flushDiagnostics();
    const files = await fsp.readdir(dir);
    const records = (await Promise.all(files.map((f) => fsp.readFile(path.join(dir, f), "utf8"))))
      .join("")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    const decision = records.find((record) => record.event === "shell-judge.decision");
    assert.ok(decision, "判断结论写 shell-judge.decision 诊断");
    assert.equal(decision?.decision, "su-approval:deny:deny", "诊断保留 c 规则判定（policy/tier）与 judge 结论");
    assert.equal(decision?.outcome, "deny", "诊断保留 judge 结论");
    assert.equal(decision?.reasonCode, "dangerous");
  } finally {
    await disposeDiagnostics();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test("judgeNotice：buildShellConfirmRequest 原样拷贝、不进入 reasonRaw（§10.4）", () => {
  const display = describeShellCommand(req("ls", ["ls"], "/proj", "普通原因"));
  display.judgeNotice = "自动代理未能完成判断：判断超时。规则判定仅作参考；自动代理未完成时才由你手批。已转你手动确认。";
  const built = buildShellConfirmRequest("sc-1", display);
  assert.equal(built.judgeNotice, display.judgeNotice, "judgeNotice 原样拷贝");
  assert.equal(built.reasonRaw, "普通原因", "judgeNotice 不进入 reasonRaw");
  assert.equal(built.reasonPlain, plainReasonFor("普通原因"), "plainReasonFor 映射不受影响");
  assert.equal(buildShellConfirmRequest("sc-2", describeShellCommand(req("ls", ["ls"]))).judgeNotice, undefined, "无值 ⇒ 字段缺省（渲染侧隐藏）");
});

// ————————————————— 2026-10-17「替我审」会话装配（PM 评审 §5.2/§十一） —————————————————

test("替我审·session：每会话构造 judge 闭包（同一份 runtimeOptions/createAdapter）；metadata 注入 turnText（≤4KB）与 judge；dispose 即清", async () => {
  const listing: ProjectListing = {
    projectRoot: FIXTURE_ROOT,
    roles: [
      {
        roleId: "A",
        cardPath: "角色卡/A/role-card.md",
        boundaryPath: "角色卡/A/boundary.yaml",
        cardText: "A",
        boundary: {
          entries: [{ root: "project", path: "src/a.ts", kind: "file", purpose: "p" }],
          boundarySource: "角色卡/A/boundary.yaml",
          acceptance: { accepted: false, source: "" },
        },
      },
    ],
    warnings: [],
    hasRoles: true,
    primaryRoleId: "A",
  };
  const judge: ShellJudgeFn = async () => ({ verdict: "allow", reason: "桩件", reasonCode: "necessary" });
  const factoryArgs: Record<string, unknown>[] = [];
  const metadataSeen: (DesktopOperatorMetadata | undefined)[] = [];
  const runtimeOptions = {};
  let capturedChannel: OperatorChannelFn | undefined;
  const mgr = new SessionManager({
    openRoleSession: async (input) => {
      capturedChannel = input.shellOperatorChannel;
      return fakeHandle();
    },
    createPiAdapterFactory: () => () => ({}) as unknown as RuntimeAdapter,
    createDemoAdapter: () => {
      throw new Error("本用例不应构造 demo 适配器");
    },
    buildProjectConfig,
    getListing: (root) => (root === FIXTURE_ROOT ? listing : undefined),
    emitEvent: () => {},
    shellOperatorChannel: async (_prompt, metadata) => {
      metadataSeen.push(metadata);
      return { outcome: "deny", operatorId: "stub", reason: "替身拒绝" };
    },
    shellArming: buildDesktopShellArming(),
    loadEffectiveConfig: STUB_LOADER,
    runtimeOptions,
    createShellJudge: (opts) => {
      factoryArgs.push(opts as unknown as Record<string, unknown>);
      return judge;
    },
  });
  await openOk(mgr, { projectRoot: FIXTURE_ROOT, roleId: "A", runtime: "pi" });
  assert.equal(factoryArgs.length, 1, "每会话构造一次 judge 闭包");
  assert.equal(factoryArgs[0].runtimeOptions, runtimeOptions, "判断用**同一份** runtimeOptions（不另读模型/env）");
  assert.equal(factoryArgs[0].runtime, "pi", "判断跟随请求会话引擎（不跨引擎）");
  assert.equal(typeof factoryArgs[0].createAdapter, "function", "判断用会话同一 createAdapter 工厂");
  assert.equal((factoryArgs[0].project as { projectRoot?: string }).projectRoot, FIXTURE_ROOT);

  const prompt = { command: "ls", argv: ["ls"], cwd: "/proj", toolCallId: "t1" };
  await capturedChannel!(prompt);
  assert.equal(metadataSeen[0]?.judge, judge, "metadata 注入每会话 judge 闭包");
  assert.equal(metadataSeen[0]?.turnText, undefined, "尚未投递 ⇒ 无 turnText");

  // 投递一轮超长文本：只留 ≤4KB（内存内），不据此 manual。
  await mgr.send("好".repeat(3000)); // >4096 UTF-8 bytes
  await capturedChannel!(prompt);
  const turnText = metadataSeen[1]?.turnText ?? "";
  assert.ok(Buffer.byteLength(turnText, "utf8") <= 4096, "turnText ≤4KB（超出截断）");
  assert.ok(turnText.length > 0, "turnText 来自本轮投递文本");

  // 会话销毁 ⇒ judge/turnText 即清（通道回到原 present 事实面）。
  await stopBounded(mgr);
  await capturedChannel!(prompt);
  assert.equal(metadataSeen.at(-1)?.judge, undefined, "dispose 后不再提供 judge 闭包");
  assert.equal(metadataSeen.at(-1)?.turnText, undefined, "dispose 后不残留 turnText");
});

// ————————————————— 2026-10-29（客户 Q1/Q2 口径修正）：脚本内容进入 judge 审查 —————————————————

test("替我审 + 脚本上下文：judge 收到脚本内容并据其裁决；开关关 ⇒ 客户卡展示内容", async () => {
  const seen: ShellJudgeRequest[] = [];
  const prompts: OperatorPrompt[] = [];
  let presented = 0;
  let displayText = "";
  const presenter = {
    async present(_prompt: OperatorPrompt, display: { text: string }) {
      presented += 1;
      displayText = display.text;
      return { allow: true };
    },
  };
  const scriptPrompt = {
    ...req("node src/tool.mjs", ["node", "src/tool.mjs"]),
    approvalContext: {
      scriptPaths: ["src/tool.mjs"],
      scripts: [{ path: "src/tool.mjs", label: "node 脚本", content: "fs.rmSync('index.html')", bytes: 22, sha256: "b".repeat(64), inWriteArea: false }],
    },
  };
  const captureJudge = (verdict: "allow" | "deny") => ({
    verdict,
    reason: "核对脚本内容后裁决",
    reasonCode: verdict === "allow" ? "necessary" : "outside-boundary",
    customerMessage: "脚本会写项目根",
  });

  // judge=deny：脚本内容被看到，裁决 deny。
  const denyCh = createDesktopOperatorChannel({
    presenter,
    operatorId: "alice",
    judge: { isEnabled: () => true },
    emitJudgeResult: () => {},
  });
  const deny = await denyCh(scriptPrompt, judgeMetadata({ judge: async (request) => { seen.push(request); return captureJudge("deny"); } }));
  assert.equal(deny.outcome, "deny");
  assert.equal(presented, 0, "judge 裁决不弹客户卡");
  assert.match(seen[0]?.approvalContext?.scripts?.[0]?.content ?? "", /fs\.rmSync/);
  assert.equal(seen[0]?.approvalContext?.scripts?.[0]?.inWriteArea, false);

  // judge=allow：安全脚本放行（judge 同样看到内容）。
  const safePrompt = {
    ...scriptPrompt,
    approvalContext: {
      scriptPaths: ["src/tool.mjs"],
      scripts: [{ path: "src/tool.mjs", label: "node 脚本", content: "console.log('safe')", bytes: 21, sha256: "c".repeat(64), inWriteArea: true }],
    },
  };
  const allowCh = createDesktopOperatorChannel({
    presenter,
    operatorId: "alice",
    judge: { isEnabled: () => true },
    emitJudgeResult: () => {},
  });
  const allow = await allowCh(safePrompt, judgeMetadata({ judge: async (request) => { seen.push(request); return captureJudge("allow"); } }));
  assert.equal(allow.outcome, "allow", "judge 审查后放行");
  assert.match(seen.at(-1)?.approvalContext?.scripts?.[0]?.content ?? "", /console\.log\('safe'\)/);

  // judge=manual（不可用/超时/解析失败路径）⇒ fail-closed 拒绝，不弹客户卡。
  const manualCh = createDesktopOperatorChannel({
    presenter,
    operatorId: "alice",
    judge: { isEnabled: () => true },
    emitJudgeResult: () => {},
  });
  const manual = await manualCh(safePrompt, judgeMetadata({ judge: async () => ({ verdict: "manual", reasonCode: "timeout", reason: "判断超时" }) }));
  assert.equal(manual.outcome, "deny", "judge manual ⇒ fail-closed 拒绝");
  assert.equal(presented, 0, "judge 不可用不回落客户卡（开关开启）");

  // 开关关闭 ⇒ 客户卡；展示文本包含脚本路径与内容（有界）。
  const offCh = createDesktopOperatorChannel({ presenter, operatorId: "bob", judge: { isEnabled: () => false } });
  const off = await offCh(scriptPrompt);
  assert.equal(off.outcome, "allow");
  assert.equal(presented, 1, "开关关 ⇒ 客户本人确认");
  assert.match(displayText, /src\/tool\.mjs/);
  assert.match(displayText, /fs\.rmSync/);
});

// ————————————————— 2026-10-29（复验 F3）：无法识别内容 ⇒ 开关开启 fail-closed；关闭客户卡 —————————————————

test("approvalContext.failClosed：开关开 ⇒ 不调 judge 直接拒绝；开关关 ⇒ 客户卡", async () => {
  let judgeCalls = 0;
  let presented = 0;
  const prompt = {
    ...req("make", ["make"]),
    approvalContext: {
      failClosed: true,
      failClosedReason: "make 未找到可读的项目配置文件，无法核对（fail-closed）",
      note: "无法识别内容",
    },
  };
  const onCh = createDesktopOperatorChannel({
    presenter: { async present() { presented += 1; return { allow: true }; } },
    operatorId: "alice",
    judge: { isEnabled: () => true },
    emitJudgeResult: () => {},
  });
  const on = await onCh(prompt, judgeMetadata({ judge: async () => { judgeCalls += 1; return { verdict: "allow", reason: "x", reasonCode: "necessary" }; } }));
  assert.equal(on.outcome, "deny", "开关开 + 内容无法识别 ⇒ fail-closed 拒绝");
  assert.equal(judgeCalls, 0, "不交 judge 代批");
  assert.equal(presented, 0, "不弹客户卡");

  const offCh = createDesktopOperatorChannel({
    presenter: { async present() { presented += 1; return { allow: true }; } },
    operatorId: "bob",
    judge: { isEnabled: () => false },
  });
  const off = await offCh(prompt);
  assert.equal(off.outcome, "allow", "开关关 ⇒ 客户本人决定");
  assert.equal(presented, 1);
  assert.equal(judgeCalls, 0);
});
