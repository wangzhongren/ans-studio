import test from 'node:test';
import assert from 'node:assert/strict';
import { selectOverlay, SOURCE_REF, SOURCE_SHA } from '../../src/common/装配/release-policy.mjs';

test('release overlay preserves Chinese build paths and excludes private data and documentation', () => {
  const result = selectOverlay(['src/common/装配/release-prepare.mjs', 'test/装配/release-packaging.test.ts',
    'package.json', '.env', '.ans/sessions/private.jsonl', 'README.md', '角色卡/装配/docs/change/release.md']);
  assert.deepEqual(result.selected, ['src/common/装配/release-prepare.mjs', 'test/装配/release-packaging.test.ts', 'package.json']);
  assert.deepEqual(result.excluded, ['.env', '.ans/sessions/private.jsonl', 'README.md', '角色卡/装配/docs/change/release.md']);
  assert.equal(SOURCE_REF, 'v2.0.0');
  assert.equal(SOURCE_SHA, '752953cf229ef9771fb574d0972b80e73ec7c27a');
});

test('release overlay selects the v2.0.0 packaging surface', () => {
  const result = selectOverlay(['.github/workflows/release.yml',
    'src/common/装配/release-policy.mjs', 'src/common/装配/release-policy.d.mts',
    'test/装配/release-packaging.test.ts', 'package.json', 'package-lock.json', 'README.md']);
  assert.deepEqual(result.selected, ['.github/workflows/release.yml',
    'src/common/装配/release-policy.mjs', 'src/common/装配/release-policy.d.mts',
    'test/装配/release-packaging.test.ts', 'package.json', 'package-lock.json']);
  assert.deepEqual(result.excluded, ['README.md']);
});

test('release refuses unreviewed production changes and similarly named private directories', () => {
  assert.throws(() => selectOverlay(['app/desktop/interface.ts']), /Unreviewed production overlay/);
  assert.throws(() => selectOverlay(['src/common/装配-other/secret.mjs']), /Unreviewed production overlay/);
  assert.throws(() => selectOverlay(['src/provider/claude/session.ts']), /Unreviewed production overlay/);
  assert.throws(() => selectOverlay(['src/provider/codex/client.ts']), /Unreviewed production overlay/);
  assert.throws(() => selectOverlay(['app/main.ts']), /Unreviewed production overlay/);
  assert.deepEqual(selectOverlay(['package.json', 'test/装配/release-packaging.test.ts', 'test/codex-adapter/electron-launch.test.ts']).selected,
    ['package.json', 'test/装配/release-packaging.test.ts']);
});

// v2.0.0：白名单为基础集 + 发布阻断修复条目（各批次用例逐项钉精确路径；冻结源 tag v2.0.0 已含全部
// 产品/测试代码）。
// v1.9.2 曾重置为基础集；v1.9.1 曾为基础集 + 1 条阻断修复条目（已随本冻结源吸收）；v1.9.0/v1.5.0 曾同样
// 重置；v1.3.0 按精确路径一次性纳入的 8 条（src/provider/codex/session.ts、6 个平台真值测试文件与
// test/桌面应用/session-rebuild-race.test.ts）均已随冻结源吸收、整批移除，回到 fail-closed/excluded。
// 未列名 test/ 文件（test/runtime-core/**、test/codex-adapter/** 等）一律 excluded、不随构建树分发。
// 本用例锁死 test/ 排除面总边界。
test('release overlay keeps the packaging surface exact: unreviewed test files stay excluded', () => {
  const result = selectOverlay(['package.json', 'test/测试/kanban-fixes-verify/f1-timeout.test.ts',
    'test/runtime-core/shell-exec-timeout.test.ts', 'test/runtime-core/fixtures.ts', 'test/codex-adapter/session.test.ts']);
  assert.deepEqual(result.selected, ['package.json']);
  assert.deepEqual(result.excluded, ['test/测试/kanban-fixes-verify/f1-timeout.test.ts',
    'test/runtime-core/shell-exec-timeout.test.ts', 'test/runtime-core/fixtures.ts', 'test/codex-adapter/session.test.ts']);
});

// v2.0.0 发布阻断修复：optional-acceptance 测试按**精确路径**入列（单文件不开目录；同目录其它测试仍
// excluded，未列名 test/ 不随构建树）。断言不放宽。
test('release overlay selects the v2.0.0 optional-acceptance blocker test by exact path only', () => {
  const result = selectOverlay(['test/桌面应用/optional-acceptance.test.ts',
    'test/桌面应用/optional-acceptance.ts', 'test/桌面应用/optional-acceptance-extra.test.ts',
    'test/桌面应用/decision-service.test.ts']);
  assert.deepEqual(result.selected, ['test/桌面应用/optional-acceptance.test.ts']);
  assert.deepEqual(result.excluded, ['test/桌面应用/optional-acceptance.ts',
    'test/桌面应用/optional-acceptance-extra.test.ts', 'test/桌面应用/decision-service.test.ts']);
});

// v2.0.0 发布阻断修复（第二批，macOS 根路径 realpath 规范化）：生产 2 条 + 测试 2 条按**精确路径**入列；
// 单文件不开目录（同目录其它测试仍 excluded，未列名 src/ 仍 fail-closed）。断言不放宽。
test('release overlay selects the v2.0.0 macOS root canonicalization blocker files by exact path only', () => {
  const result = selectOverlay([
    'src/provider/trunk/impl/git-command.ts',
    'src/service/runtime/session.ts',
    'test/runtime-core/project-root-canonicalization.test.ts',
    'test/runtime-core/write-gate-context.test.ts',
    'test/runtime-core/session.test.ts',
    'test/runtime-core/fixtures.ts',
  ]);
  assert.deepEqual(result.selected, [
    'src/provider/trunk/impl/git-command.ts',
    'src/service/runtime/session.ts',
    'test/runtime-core/project-root-canonicalization.test.ts',
    'test/runtime-core/write-gate-context.test.ts',
  ]);
  assert.deepEqual(result.excluded, ['test/runtime-core/session.test.ts', 'test/runtime-core/fixtures.ts']);
  assert.throws(() => selectOverlay(['src/provider/trunk/impl/git-command-extra.ts']), /Unreviewed production overlay/);
  assert.throws(() => selectOverlay(['src/service/runtime/session-extra.ts']), /Unreviewed production overlay/);
});

// v2.0.0 发布阻断修复（第三批，macOS 根路径规范化在编排层的第二处比较）：生产 1 条按**精确路径**
// 入列；单文件不开目录（同目录其它 src/ 文件与未列名 test/ 仍 excluded/fail-closed）。断言不放宽。
// v2.0.0 发布阻断修复（B3-2，CI Windows 8.3 短名 TEMP）：生产 1 条（trunk-runtime.ts）+ 回归测试 1 条
// （run-role-managed-root-alias.test.ts）按**精确路径**入列；同目录其它文件仍 fail-closed/excluded。
test('release overlay selects the v2.0.0 orchestration root-canonicalization blocker files by exact path only', () => {
  const result = selectOverlay([
    'src/pipeline/orchestration/run-role.ts',
    'src/pipeline/orchestration/trunk-runtime.ts',
    'test/编排/run-role-managed-root-alias.test.ts',
    'test/编排/run-role-fixed-b2.test.ts',
  ]);
  assert.deepEqual(result.selected, ['src/pipeline/orchestration/run-role.ts',
    'src/pipeline/orchestration/trunk-runtime.ts', 'test/编排/run-role-managed-root-alias.test.ts']);
  assert.deepEqual(result.excluded, ['test/编排/run-role-fixed-b2.test.ts']);
  assert.throws(() => selectOverlay(['src/pipeline/orchestration/trunk-runtime-extra.ts']), /Unreviewed production overlay/);
  assert.throws(() => selectOverlay(['src/pipeline/orchestration/run-role-extra.ts']), /Unreviewed production overlay/);
});

// v2.0.0 发布阻断修复（第四批，B3-1/B3-3）：生产 1 条（app/desktop/customer-input.ts——C1 `@决策`
// 指令优先恢复）+ 测试 3 条（directive-decision / customer-authorization-plane-integration /
// chief-workflow——有界等待、过时期望更新与清理竞态，断言未放宽）按**精确路径**入列；单文件不开目录
// （同目录其它测试仍 excluded，未列名 app//src/ 仍 fail-closed）。
test('release overlay selects the v2.0.0 directive-decision and CI-hang blocker files by exact path only', () => {
  const result = selectOverlay([
    'app/desktop/customer-input.ts',
    'test/桌面应用/directive-decision.test.ts',
    'test/测试/customer-authorization-plane-integration.test.ts',
    'test/桌面应用/chief-workflow.test.ts',
    'test/桌面应用/decision-service.test.ts',
    'test/测试/t1-pipeline-integration.test.ts',
  ]);
  assert.deepEqual(result.selected, [
    'app/desktop/customer-input.ts',
    'test/桌面应用/directive-decision.test.ts',
    'test/测试/customer-authorization-plane-integration.test.ts',
    'test/桌面应用/chief-workflow.test.ts',
  ]);
  assert.deepEqual(result.excluded, [
    'test/桌面应用/decision-service.test.ts',
    'test/测试/t1-pipeline-integration.test.ts',
  ]);
  assert.throws(() => selectOverlay(['app/desktop/customer-input-extra.ts']), /Unreviewed production overlay/);
  assert.throws(() => selectOverlay(['app/desktop/interface.ts']), /Unreviewed production overlay/);
  // blockers-2 既有条目仍在（不重复、不回归）。
  assert.deepEqual(
    selectOverlay(['src/provider/trunk/impl/git-command.ts', 'test/runtime-core/project-root-canonicalization.test.ts']).selected,
    ['src/provider/trunk/impl/git-command.ts', 'test/runtime-core/project-root-canonicalization.test.ts'],
  );
});

// v2.0.0 发布阻断修复（B3-2c，同一 8.3 短名根在 trunk store 的相邻残余）：生产 1 条
// （git-trunk-store.ts——assertControlPaths 按 native realpath 归一控制路径根）按**精确路径**入列；
// 单文件不开目录（同目录其它 src/ 文件仍 fail-closed）；回归测试用例落在既有白名单文件内。
test('release overlay selects the v2.0.0 trunk-store 8.3 root blocker file by exact path only', () => {
  const result = selectOverlay([
    'src/provider/trunk/impl/git-trunk-store.ts',
    'test/runtime-core/project-root-canonicalization.test.ts',
  ]);
  assert.deepEqual(result.selected, [
    'src/provider/trunk/impl/git-trunk-store.ts',
    'test/runtime-core/project-root-canonicalization.test.ts',
  ]);
  assert.deepEqual(result.excluded, []);
  assert.throws(() => selectOverlay(['src/provider/trunk/impl/git-trunk-store-extra.ts']), /Unreviewed production overlay/);
  assert.throws(() => selectOverlay(['src/provider/trunk/impl/git-candidate-store.ts']), /Unreviewed production overlay/);
});

// v2.0.0 发布阻断修复（B3-4，G-4 文本钉 + chain-enforcement 语义）：测试 2 条按**精确路径**入列；
// 单文件不开目录（同目录相似名/其它测试仍 excluded，未列名 test/ 不随构建树）。断言不放宽。
test('release overlay selects the v2.0.0 G-4 and chain-enforcement blocker tests by exact path only', () => {
  const result = selectOverlay([
    'test/桌面应用/boundary-refresh.test.ts',
    'test/桌面应用/chain-enforcement.test.ts',
    'test/桌面应用/boundary-refresh-extra.test.ts',
    'test/桌面应用/chain-enforcement-extra.test.ts',
    'test/桌面应用/decision-service.test.ts',
  ]);
  assert.deepEqual(result.selected, [
    'test/桌面应用/boundary-refresh.test.ts',
    'test/桌面应用/chain-enforcement.test.ts',
  ]);
  assert.deepEqual(result.excluded, [
    'test/桌面应用/boundary-refresh-extra.test.ts',
    'test/桌面应用/chain-enforcement-extra.test.ts',
    'test/桌面应用/decision-service.test.ts',
  ]);
  // blockers-2/3 既有条目仍在（不重复、不回归）。
  assert.deepEqual(
    selectOverlay(['test/桌面应用/optional-acceptance.test.ts', 'test/桌面应用/chief-workflow.test.ts']).selected,
    ['test/桌面应用/optional-acceptance.test.ts', 'test/桌面应用/chief-workflow.test.ts'],
  );
});

// v2.0.0 发布阻断修复（第六批，replay-safe-retry CI 失败 + 同族挂起清障）：测试 1 条按**精确路径**
// 入列；单文件不开目录（同目录相似名/其它测试仍 excluded，未列名 test/ 不随构建树）。断言不放宽。
test('release overlay selects the v2.0.0 replay-safe-retry blocker test by exact path only', () => {
  const result = selectOverlay([
    'test/桌面应用/replay-safe-retry.test.ts',
    'test/桌面应用/replay-safe-retry-extra.test.ts',
    'test/桌面应用/message-queue-extra.test.ts',
    'test/桌面应用/decision-service.test.ts',
  ]);
  assert.deepEqual(result.selected, ['test/桌面应用/replay-safe-retry.test.ts']);
  assert.deepEqual(result.excluded, [
    'test/桌面应用/replay-safe-retry-extra.test.ts',
    'test/桌面应用/message-queue-extra.test.ts',
    'test/桌面应用/decision-service.test.ts',
  ]);
  // blockers-2/3/4 既有条目仍在（不重复、不回归）。
  assert.deepEqual(
    selectOverlay(['test/桌面应用/boundary-refresh.test.ts', 'test/桌面应用/chain-enforcement.test.ts']).selected,
    ['test/桌面应用/boundary-refresh.test.ts', 'test/桌面应用/chain-enforcement.test.ts'],
  );
});

// v2.0.0 发布阻断修复（第七批，/proj 夹具族批量修复）：测试 8 条按**精确路径**入列；单文件不开目录
// （同目录相似名/其它测试仍 excluded，未列名 test/ 不随构建树）。断言不放宽。
// 第七批当时明确不入列：`handback-delivery.test.ts` 与 `queue-visibility.test.ts` 暴露产品回归（单模型
// 回交合批被移除、坏形状回交事件 TypeError 防线失效），按「发现产品回归即停下」未改、未入列。两项已在
// 第八批随产品修复完成 /proj 迁移并入列（单文件边界由下方第八批用例另行断言），本用例的 excluded 样本
// 替换为仍 excluded 的同目录文件，断言未放宽。
test('release overlay selects the v2.0.0 /proj fixture-family blocker tests by exact path only', () => {
  const selected = [
    'test/桌面应用/request-timeout-wiring.test.ts',
    'test/桌面应用/abort-unwedge.test.ts',
    'test/桌面应用/message-queue.test.ts',
    'test/桌面应用/operator-channel.test.ts',
    'test/桌面应用/p0-halt-and-images.test.ts',
    'test/桌面应用/queue-withdraw-lru.test.ts',
    'test/桌面应用/dispatch-fresh-enum.test.ts',
    'test/桌面应用/turn-lease.test.ts',
  ];
  const extras = [
    'test/桌面应用/request-timeout-wiring-extra.test.ts',
    'test/桌面应用/turn-lease-extra.test.ts',
    'test/桌面应用/session-rebuild-race.test.ts',
    'test/桌面应用/watchdog-reuse.test.ts',
    'test/桌面应用/decision-service.test.ts',
  ];
  const result = selectOverlay([...selected, ...extras]);
  assert.deepEqual(result.selected, selected);
  assert.deepEqual(result.excluded, extras);
  // 第六批既有条目仍在（不重复、不回归）。
  assert.deepEqual(selectOverlay(['test/桌面应用/replay-safe-retry.test.ts']).selected, ['test/桌面应用/replay-safe-retry.test.ts']);
});

// v2.0.0 发布阻断修复（第七批 B7-3，清理缺口：stop/dispose/临时目录）：测试/夹具 8 条按**精确路径**入列；
// 单文件不开目录（同目录相似名/其它测试仍 excluded，未列名 test/ 不随构建树）。断言不放宽。
test('release overlay selects the v2.0.0 B7-3 cleanup-gap test and fixture files by exact path only', () => {
  const selected = [
    'test/桌面应用/download-decision.test.ts',
    'test/测试/su-shell-approval-verify/c-desktop-injection.test.ts',
    'test/测试/turn-watch-verify/c-cross-runtime-settings.test.ts',
    'test/测试/g4-skill-verify/fixture.ts',
    'test/测试/g4-skill-verify/e-handler.test.ts',
    'test/测试/g4-skill-verify/f-fingerprint.test.ts',
    'test/测试/g4v2-mcp-verify/f-fixture.ts',
    'test/测试/g4v2-mcp-verify/f-handler.test.ts',
  ];
  const extras = [
    'test/桌面应用/download-request.test.ts',
    'test/测试/su-shell-approval-verify/d-extra.test.ts',
    'test/测试/turn-watch-verify/d-extra.test.ts',
    'test/测试/g4-skill-verify/g-fixture.ts',
    'test/测试/g4v2-mcp-verify/g-extra.test.ts',
    'test/桌面应用/decision-service.test.ts',
  ];
  const result = selectOverlay([...selected, ...extras]);
  assert.deepEqual(result.selected, selected);
  assert.deepEqual(result.excluded, extras);
  // 第七批 B7-1/2 既有条目仍在（不重复、不回归）；第六批条目亦在。
  assert.deepEqual(selectOverlay(['test/桌面应用/request-timeout-wiring.test.ts']).selected, ['test/桌面应用/request-timeout-wiring.test.ts']);
  assert.deepEqual(selectOverlay(['test/桌面应用/replay-safe-retry.test.ts']).selected, ['test/桌面应用/replay-safe-retry.test.ts']);
});

// v2.0.0 发布阻断修复（第八批，桌面回交产品回归恢复 + /proj 夹具族收尾）：生产 1 条 + 测试 2 条按
// **精确路径**入列；单文件不开目录（同目录相似名/其它测试仍 excluded，未列名 app//src/ 仍 fail-closed）。
// app/desktop/session.ts：`e71501c` 引入的两处产品回归由桌面窗口角色修复（单模型回交合批恢复 +
// handleHandback 形状防线先行）；handback-delivery / queue-visibility 完成 /proj→mkdtemp 真实根迁移后
// 入列。两项已登记的非回归待批仍逐名保留 red（trio 裸回交夹具缺真实任务账本、星形回交正文新增
// [收口依据…] 后缀），见角色卡/测试/docs/change/2026-11-12_release-blocker-handback-fixture-migration.md。
// 断言不放宽。
test('release overlay selects the v2.0.0 handback-guard and fixture-migration files by exact path only', () => {
  const selected = [
    'app/desktop/session.ts',
    'test/桌面应用/handback-delivery.test.ts',
    'test/桌面应用/queue-visibility.test.ts',
  ];
  const extras = [
    'test/桌面应用/handback-delivery-extra.test.ts',
    'test/桌面应用/queue-visibility-extra.test.ts',
    'test/桌面应用/decision-service.test.ts',
  ];
  const result = selectOverlay([...selected, ...extras]);
  assert.deepEqual(result.selected, selected);
  assert.deepEqual(result.excluded, extras);
  // app/ 单文件不开目录：相似名/同目录未列名文件仍 fail-closed。
  assert.throws(() => selectOverlay(['app/desktop/session-extra.ts']), /Unreviewed production overlay/);
  assert.throws(() => selectOverlay(['app/desktop/interface.ts']), /Unreviewed production overlay/);
  // 第七批 B7-1/2 与 B7-3 既有条目仍在（不重复、不回归）。
  assert.deepEqual(selectOverlay(['test/桌面应用/request-timeout-wiring.test.ts']).selected, ['test/桌面应用/request-timeout-wiring.test.ts']);
  assert.deepEqual(selectOverlay(['test/桌面应用/download-decision.test.ts']).selected, ['test/桌面应用/download-decision.test.ts']);
});

// v1.5.0 白名单重置后，v1.3.0 的一次性条目回到基础规则：生产修复落 src/ 即 fail-closed，
// 7 个测试文件（6 个平台真值分支 + session-rebuild-race 夹具修复）落 test/ excluded，不随构建树。
// v2.0.0 B7-3 清理缺口：f-fingerprint 按精确路径**重新入列**（单文件边界由上方 B7-3 用例另行断言），
// 本用例不再把该文件算作 excluded；其余条目与同目录未列名文件仍 excluded。断言未放宽。
test('release overlay returns v1.3.0 one-off entries to fail-closed or excluded', () => {
  assert.throws(() => selectOverlay(['src/provider/codex/session.ts']), /Unreviewed production overlay/);
  const result = selectOverlay(['test/pi-adapter/installed-mcp-servers.test.ts',
    'test/测试/g4-skill-verify/b-render-double-check.test.ts',
    'test/测试/g4v2-mcp-verify/g-claude-launcher.test.ts', 'test/测试/g4v2-mcp-verify/j-pi.test.ts',
    'test/测试/g5-reasoning-verify/h-scope-audit.test.ts',
    'test/桌面应用/session-rebuild-race.test.ts']);
  assert.deepEqual(result.selected, []);
  assert.deepEqual(result.excluded, ['test/pi-adapter/installed-mcp-servers.test.ts',
    'test/测试/g4-skill-verify/b-render-double-check.test.ts',
    'test/测试/g4v2-mcp-verify/g-claude-launcher.test.ts', 'test/测试/g4v2-mcp-verify/j-pi.test.ts',
    'test/测试/g5-reasoning-verify/h-scope-audit.test.ts',
    'test/桌面应用/session-rebuild-race.test.ts']);
});

// v1.4.0 overlay-2（首跑 run 39389502551 后按精确路径列入的 1 项产品修复 + 4 项测试/夹具修复）
// 已随 v1.5.0 冻结源吸收、整批移出白名单：生产修复回到 src/ fail-closed，测试文件落 test/ excluded，
// 同目录未列名文件同样不随构建树；断言不放宽。
// 例外：test/桌面应用/interface.test.ts 于 v1.7.0 发布阻断修复中重新按精确路径入列，
// 其入选由下方 v1.7.0 blocking-fix 用例断言；本用例保留其余条目的 fail-closed/excluded 边界。
test('release overlay returns v1.4.0 overlay-2 entries to fail-closed or excluded', () => {
  assert.throws(() => selectOverlay(['src/common/编排/shell-command-guard.ts']), /Unreviewed production overlay/);
  const result = selectOverlay(['test/编排/shell-command-guard.test.ts',
    'test/编排/flow-service.test.ts',
    'test/桌面应用/runtime-resolution.test.ts']);
  assert.deepEqual(result.selected, []);
  assert.deepEqual(result.excluded, ['test/编排/shell-command-guard.test.ts',
    'test/编排/flow-service.test.ts',
    'test/桌面应用/runtime-resolution.test.ts']);
});

// v1.5.0 overlay 追加（三平台 CI 前置修复）已随 v1.9.0 冻结源吸收、整批移出白名单：生产修复回到 src/
// fail-closed，7 个测试/夹具与同目录未列名 test/ 文件落 excluded、不随构建树；断言不放宽。
test('release overlay returns v1.5.0 fix entries to fail-closed or excluded', () => {
  assert.throws(() => selectOverlay(['src/common/codex-adapter/reasoning-catalog.ts']), /Unreviewed production overlay/);
  const result = selectOverlay(['test/codex-adapter/reasoning-catalog.test.ts',
    'test/codex-adapter/fixtures.ts',
    'test/桌面UI/source-guard.test.ts',
    'test/runtime-core/file-write-safety.test.ts',
    'test/测试/g5-reasoning-verify/helpers.ts',
    'test/测试/g5-reasoning-verify/compatibility-loopback.test.ts',
    'test/测试/governance-e2e-auto/c-appointment-timing.test.ts',
    'test/codex-adapter/judge-mode.test.ts',
    'test/桌面UI/anchor-view.test.ts',
    'test/runtime-core/abort-quarantine.test.ts',
    'test/测试/g5-reasoning-verify/d-codex.test.ts',
    'test/测试/governance-e2e-auto/d-dispatch-listing.test.ts']);
  assert.deepEqual(result.selected, []);
  assert.deepEqual(result.excluded, ['test/codex-adapter/reasoning-catalog.test.ts',
    'test/codex-adapter/fixtures.ts',
    'test/桌面UI/source-guard.test.ts',
    'test/runtime-core/file-write-safety.test.ts',
    'test/测试/g5-reasoning-verify/helpers.ts',
    'test/测试/g5-reasoning-verify/compatibility-loopback.test.ts',
    'test/测试/governance-e2e-auto/c-appointment-timing.test.ts',
    'test/codex-adapter/judge-mode.test.ts',
    'test/桌面UI/anchor-view.test.ts',
    'test/runtime-core/abort-quarantine.test.ts',
    'test/测试/g5-reasoning-verify/d-codex.test.ts',
    'test/测试/governance-e2e-auto/d-dispatch-listing.test.ts']);
});

// v1.7.0 发布阻断修复（tag v1.7.0 不可移动，当时经评审走显式 overlay）已随 v1.9.0 冻结源吸收、
// 整批移出白名单：生产修复回到 src/ fail-closed，3 个测试修复与同目录未列名 test/ 文件落 excluded；
// 断言不放宽。
test('release overlay returns v1.7.0 blocking-fix entries to fail-closed or excluded', () => {
  assert.throws(() => selectOverlay(['src/common/shared/diagnostics.ts']), /Unreviewed production overlay/);
  const result = selectOverlay(['test/桌面应用/interface.test.ts',
    'test/桌面应用/project-document.test.ts',
    'test/桌面应用/acceptance-dispatch.test.ts',
    'test/桌面应用/runtime-resolution.test.ts',
    'test/桌面应用/session-rebuild-race.test.ts']);
  assert.deepEqual(result.selected, []);
  assert.deepEqual(result.excluded, ['test/桌面应用/interface.test.ts',
    'test/桌面应用/project-document.test.ts',
    'test/桌面应用/acceptance-dispatch.test.ts',
    'test/桌面应用/runtime-resolution.test.ts',
    'test/桌面应用/session-rebuild-race.test.ts']);
  assert.throws(() => selectOverlay(['src/common/编排/flow-service.ts']), /Unreviewed production overlay/);
});

// v1.8.0 发布阻断修复（tag v1.8.0 不可移动，当时经评审走显式 overlay）已随 v1.9.0 冻结源吸收、
// 整批移出白名单：生产修复回到 app//src/ fail-closed，4 个测试修复与同目录未列名 test/ 文件落 excluded；
// 断言不放宽。
// 例外：app/desktop/session.ts 于 v2.0.0 第八批（桌面回交产品回归恢复）以精确路径**重新入列**，其单文件
// 边界由下方第八批用例另行断言；本用例改用仍 fail-closed 的同目录文件作样本。
test('release overlay returns v1.8.0 blocking-fix entries to fail-closed or excluded', () => {
  assert.throws(() => selectOverlay(['app/desktop/project.ts']), /Unreviewed production overlay/);
  const result = selectOverlay(['test/桌面应用/role-log.test.ts',
    'test/测试/lightweight-permission-repairs.test.ts',
    'test/测试/t1-pipeline-integration.test.ts',
    'test/编排/workflow-preconditions.test.ts',
    'test/测试/governance-e2e-auto/i-full-chain.test.ts',
    'test/桌面应用/stuck-redispatch.test.ts']);
  assert.deepEqual(result.selected, []);
  assert.deepEqual(result.excluded, ['test/桌面应用/role-log.test.ts',
    'test/测试/lightweight-permission-repairs.test.ts',
    'test/测试/t1-pipeline-integration.test.ts',
    'test/编排/workflow-preconditions.test.ts',
    'test/测试/governance-e2e-auto/i-full-chain.test.ts',
    'test/桌面应用/stuck-redispatch.test.ts']);
  assert.throws(() => selectOverlay(['app/desktop/interface.ts']), /Unreviewed production overlay/);
});

// v1.8.2 发布阻断修复（tag v1.8.2 不可移动，当时经评审走显式 overlay）已随 v1.9.0 冻结源吸收、
// 整批移出白名单：4 个测试文件的清理竞态修复与同目录未列名 test/ 文件落 excluded；app//src/ 未列名仍
// fail-closed。断言不放宽。
// v1.8.2 清理条目的存量边界：run-pin/application-line/task-state/watchdog-reuse 仍 excluded；
// chain-enforcement 于 v2.0.0 B3-4 以精确路径**重新入列**（v2.0.0 来源门语义更新），其单文件边界
// 由上方 B3-4 用例另行断言——本用例不再把该文件算作 excluded。
test('release overlay returns v1.8.2 test-cleanup entries to fail-closed or excluded', () => {
  const result = selectOverlay(['test/桌面应用/chain-enforcement.test.ts',
    'test/桌面应用/run-pin.test.ts',
    'test/桌面应用/application-line.test.ts',
    'test/编排/task-state.test.ts',
    'test/桌面应用/watchdog-reuse.test.ts']);
  assert.deepEqual(result.selected, ['test/桌面应用/chain-enforcement.test.ts']);
  assert.deepEqual(result.excluded, ['test/桌面应用/run-pin.test.ts',
    'test/桌面应用/application-line.test.ts',
    'test/编排/task-state.test.ts',
    'test/桌面应用/watchdog-reuse.test.ts']);
  assert.throws(() => selectOverlay(['app/desktop/interface.ts']), /Unreviewed production overlay/);
});

import { copyFile, mkdtemp, mkdir, readFile, realpath, rename, writeFile, rm, stat, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { directDeliverySources, inspectDirectDeliveryPackage, probePackagedClaude } from '../../src/common/装配/direct-delivery-package.mjs';

const releaseVersion = '2.3.0';
const releaseSourceRef = `v${releaseVersion}`;
const sha256 = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');

function releaseGit(root: string, ...args: string[]): string {
  const result = spawnSync('git', ['-c', 'core.autocrlf=false', '-c', 'user.name=Release Fixture',
    '-c', 'user.email=release-fixture@example.invalid', ...args], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

async function exactReleaseRepo(dir: string) {
  const root = path.join(dir, 'repository');
  await mkdir(root);
  releaseGit(root, 'init', '--quiet');
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ version: releaseVersion }));
  await writeDeliveryFiles(root);
  const lock = path.join(root, 'package-lock.json');
  const writeLock = (version: string) => writeFile(lock, JSON.stringify({
    version: releaseVersion, packages: { '': { version } },
  }));
  await writeLock('2.1.0');
  releaseGit(root, 'add', '.');
  releaseGit(root, 'commit', '--quiet', '-m', 'Version-mismatch fixture');
  const wrongVersion = releaseGit(root, 'rev-parse', 'HEAD');
  await writeLock(releaseVersion);
  releaseGit(root, 'add', 'package-lock.json');
  releaseGit(root, 'commit', '--quiet', '-m', 'Frozen release fixture');
  return { root, wrongVersion, commit: releaseGit(root, 'rev-parse', 'HEAD'),
    tree: releaseGit(root, 'rev-parse', 'HEAD^{tree}'), lock };
}

test('exact release preparation requires matching SHA, root versions and existing tag', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'ans-exact-release-freeze-'));
  try {
    const { root, wrongVersion, commit, tree } = await exactReleaseRepo(dir);
    const target = path.join(root, '.release/source');
    const prepare = fileURLToPath(new URL('../../src/common/装配/release-prepare.mjs', import.meta.url));
    const run = (source = commit, workflow = commit, sourceRef = releaseSourceRef) => spawnSync(process.execPath, [prepare], {
      cwd: root, encoding: 'utf8',
      env: { ...process.env, SOURCE_REF: sourceRef, RELEASE_SOURCE_SHA: source, GITHUB_SHA: workflow },
    });
    assert.match(run(wrongVersion).stderr, /workflow SHA and checkout HEAD must match/);
    assert.match(run(commit, wrongVersion).stderr, /workflow SHA and checkout HEAD must match/);
    assert.match(run(commit, commit, 'refs/tags/v2.3.0').stderr, /Unsupported release source/);
    assert.match(run(commit, commit, 'v2.03.0').stderr, /Unsupported release source/);
    assert.match(run(commit, commit, 'v2.3.1').stderr, /lockfile root versions must match v2\.3\.1/);
    releaseGit(root, 'checkout', '--quiet', '--detach', wrongVersion);
    assert.match(run(wrongVersion, wrongVersion).stderr, /lockfile root versions/);
    releaseGit(root, 'checkout', '--quiet', '--detach', commit);
    releaseGit(root, 'tag', releaseSourceRef, wrongVersion);
    assert.match(run().stderr, /points to a different commit/);
    assert.deepEqual(await stat(target).catch(error => error.code), 'ENOENT');
    // This tag belongs to the isolated fixture, never to the publishing repository.
    releaseGit(root, 'tag', '--delete', releaseSourceRef);
    const prepared = run();
    assert.equal(prepared.status, 0, prepared.stderr);
    assert.equal((await stat(path.join(target, '.git'))).isDirectory(), true);
    assert.equal(releaseGit(target, 'rev-parse', 'HEAD'), commit);
    assert.equal(releaseGit(target, 'write-tree'), tree);
    assert.equal(releaseGit(root, 'tag', '--list', releaseSourceRef), '');
    const proof = JSON.parse(await readFile(path.join(target, 'release-provenance.json'), 'utf8'));
    assert.equal(proof.sourceRef, releaseSourceRef);
    assert.equal(proof.sourceSha, commit);
    assert.equal(proof.overlaySha, commit);
    assert.equal(proof.actualTree, tree);
    assert.deepEqual(proof.overlayPaths, []);
    assert.deepEqual(proof.excludedChanges, []);
    assert.equal((await readFile(path.join(root, '.release/overlay.patch'))).length, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

async function writeDeliveryFiles(root: string) {
  for (const file of directDeliverySources) {
    const absolute = path.join(root, file);
    await mkdir(path.dirname(absolute), { recursive: true });
    await writeFile(absolute, `fixture: ${file}\n`);
  }
}

test('archive inspection rejects legacy binaries, workflow presets and foreign Claude packages', async () => {
  const archive = await mkdtemp(path.join(tmpdir(), 'ans-direct-archive-'));
  const resources = path.join(archive, 'resources');
  try {
    const application = path.join(resources, 'app');
    await writeDeliveryFiles(application);
    const inspected = await inspectDirectDeliveryPackage(resources, archive);
    assert.equal(inspected.runtimeAssetsAbsent, true);
    assert.equal(inspected.workflowSdkAbsent, true);
    assert.equal(inspected.workflowPresetsAbsent, true);
    assert.equal(inspected.sourceSha256['app/main.ts'], sha256('fixture: app/main.ts\n'));
    const binary = path.join(archive, 'DaPrD.ExE');
    await writeFile(binary, 'legacy');
    await assert.rejects(inspectDirectDeliveryPackage(resources, archive), /Retired workflow runtime/);
    await rm(binary);
    const retiredSdk = path.join(application, 'node_modules', '@dapr', 'dapr');
    await mkdir(retiredSdk, { recursive: true });
    await assert.rejects(inspectDirectDeliveryPackage(resources, archive), /Retired workflow runtime/);
    await rm(retiredSdk, { recursive: true });
    const foreignCli = path.join(application, 'node_modules', '@anthropic-ai', 'claude-agent-sdk-foreign');
    await mkdir(foreignCli, { recursive: true });
    await assert.rejects(inspectDirectDeliveryPackage(resources, archive), /different platform or architecture/);
    await rm(foreignCli, { recursive: true });
    await mkdir(path.join(application, 'docs', 'workflows'), { recursive: true });
    await assert.rejects(inspectDirectDeliveryPackage(resources, archive), /Retired workflow presets/);
  } finally {
    await rm(archive, { recursive: true, force: true });
  }
});

test('Claude archive probe tolerates a TEMP alias and rejects a package redirected outside the archive', async () => {
  const temporary = await mkdtemp(path.join(tmpdir(), 'ans-claude-probe-'));
  const dir = await realpath(temporary);
  const archive = path.join(dir, 'archive');
  const archiveAlias = path.join(dir, 'archive-alias');
  const resources = path.join(archive, 'resources');
  const scope = path.join(resources, 'app', 'node_modules', '@anthropic-ai');
  const sdk = path.join(scope, 'claude-agent-sdk');
  const nativeName = `claude-agent-sdk-${process.platform}-${process.arch}`;
  const packageName = '@anthropic-ai/' + nativeName;
  const native = path.join(scope, nativeName);
  const binary = path.join(native, process.platform === 'win32' ? 'claude.exe' : 'claude');
  const nativeManifest = { name: packageName, version: '1.2.3', os: [process.platform], cpu: [process.arch] };
  const probe = async (entry: string) => probePackagedClaude({ resources: entry,
    scratch: await mkdtemp(path.join(dir, 'scratch-')), env: { SystemRoot: process.env.SystemRoot ?? '' } });
  try {
    await mkdir(sdk, { recursive: true });
    await mkdir(native);
    await writeFile(path.join(sdk, 'package.json'), JSON.stringify({
      claudeCodeVersion: process.version, optionalDependencies: { [packageName]: nativeManifest.version },
    }));
    await writeFile(path.join(native, 'package.json'), JSON.stringify(nativeManifest));
    await copyFile(process.execPath, binary);

    const directoryLink = process.platform === 'win32' ? 'junction' : 'dir';
    await symlink(archive, archiveAlias, directoryLink);
    const proof = { packageName, packageVersion: nativeManifest.version, cliVersion: process.version };
    assert.deepEqual(await probe(path.join(archiveAlias, 'resources')), proof);
    assert.deepEqual(await probe(path.join(temporary, 'archive', 'resources')), proof);

    const manifest = path.join(native, 'package.json');
    await writeFile(manifest, JSON.stringify({ ...nativeManifest, version: '2.0.0' }));
    await assert.rejects(probe(resources), /metadata does not match/);
    await writeFile(manifest, JSON.stringify(nativeManifest));

    const foreign = path.join(dir, 'foreign-native');
    await rename(native, foreign);
    await symlink(foreign, native, directoryLink);
    await assert.rejects(probe(resources), /must resolve inside this archive/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('exact release collection rechecks the checkout, package version and packaged direct delivery', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'ans-exact-release-collect-'));
  try {
    const { root, commit, tree, lock } = await exactReleaseRepo(dir);
    const assets = path.join(dir, 'assets');
    const proofs = path.join(dir, 'proofs');
    await mkdir(assets);
    await mkdir(proofs);
    const sourceSha256 = Object.fromEntries(await Promise.all(directDeliverySources.map(async file =>
      [file, sha256(await readFile(path.join(root, file)))])));
    const provenance = {
      sourceRef: releaseSourceRef, sourceSha: commit, overlaySha: commit, actualTree: tree,
      overlayPaths: [], excludedChanges: [], overlayPatchSha256: sha256(''),
    };
    const packages = [];
    const targets = [{ platform: 'darwin', arch: 'arm64', distribution: 'mac' },
      { platform: 'win32', arch: 'x64', distribution: 'win' }];
    for (const { platform, arch, distribution } of targets) {
      const target = `${platform}-${arch}`;
      const artifactName = `ANS-Studio-${releaseVersion}-${distribution}-${arch}.zip`;
      const bytes = Buffer.from(`fixture ${target}`);
      const artifact = { file: artifactName, size: bytes.length, sha256: sha256(bytes) };
      const checks = {entry:true,rootMounted:true,driver:true,csp:true,cspViolations:true,dom:true,preload:true,ipc:true,importDisabled:true,missingConfiguration:true,settingsEntryDisabled:true,envPathMatches:true,console:true,load:true};
      const value = {
        ...provenance, packageVersion: releaseVersion, platform, arch, lockSha256: sha256(await readFile(lock)), builder: '26.15.3',
        directDelivery: { sourceSha256, runtimeAssetsAbsent: true, workflowSdkAbsent: true, workflowPresetsAbsent: true,
          runtime: { desktopInterfaceLoaded: true, sqliteReady: true, bundledSyntaxCheck: true, preloadDirectOnly: true, claudeSdkInitialized: true },
        },
        smoke: { ok: true, isPackaged: true, platform, arch, checks, version: releaseVersion }, process: { code: 0 },
        nativeDependencies: {sdkImports: 'PACKAGED_SDK_IMPORTS_OK', codexVersion: 'codex-cli 0.162.1', claudeVersion: 'native fixture',
          claudeNative: { packageName: `@anthropic-ai/claude-agent-sdk-${target}`, packageVersion: '0.3.299', cliVersion: 'native fixture' } }, artifact,
      };
      const manifest = path.join(assets, `manifest-${target}.json`);
      packages.push({ manifest, value });
      await writeFile(manifest, JSON.stringify(value));
      await writeFile(path.join(assets, artifactName), bytes);
      await writeFile(path.join(assets, `SHA256SUMS-${target}.txt`), `${artifact.sha256}  ${artifactName}\n`);
      const proof = path.join(proofs, `provenance-${distribution}-${arch}`);
      await mkdir(proof);
      await writeFile(path.join(proof, 'overlay.patch'), '');
      await writeFile(path.join(proof, 'release-provenance.json'), JSON.stringify(provenance));
    }
    const collect = fileURLToPath(new URL('../../src/common/装配/release-assets.mjs', import.meta.url));
    const run = (source = commit) => spawnSync(process.execPath, [collect, assets, proofs], {
      cwd: root, encoding: 'utf8',
      env: { ...process.env, SOURCE_REF: releaseSourceRef, RELEASE_SOURCE_SHA: source, GITHUB_SHA: commit },
    });
    const verified = run();
    assert.equal(verified.status, 0, verified.stderr);
    assert.match(verified.stdout, /RELEASE_ASSET_SET_VERIFIED darwin-arm64 win32-x64\s*$/);
    assert.match(run('b'.repeat(40)).stderr, /collection checkout must match/);
    const selected = packages[1];
    for (const [change, failure] of [
      [{ sourceSha: 'a'.repeat(40) }, /source identity/],
      [{ actualTree: 'a'.repeat(40) }, /source, version or empty overlay differs/],
      [{ packageVersion: '2.1.0' }, /source, version or empty overlay differs/],
      [{ lockSha256: 'a'.repeat(64) }, /source, version or empty overlay differs/],
      [{ nativeDependencies: { ...selected.value.nativeDependencies, claudeNative: undefined } }, /Missing packaged Claude native CLI evidence/],
      [{ directDelivery: { ...selected.value.directDelivery, runtime: undefined } }, /Missing packaged direct-delivery evidence/],
      [{ directDelivery: { ...selected.value.directDelivery, runtimeAssetsAbsent: false } }, /Missing packaged direct-delivery evidence/],
      [{ directDelivery: { ...selected.value.directDelivery, sourceSha256: {} } }, /Direct-delivery source identity differs/],
    ] as const) {
      await writeFile(selected.manifest, JSON.stringify({ ...selected.value, ...change }));
      const rejected = run();
      assert.notEqual(rejected.status, 0);
      assert.match(rejected.stderr, failure);
    }
    await writeFile(selected.manifest, JSON.stringify(selected.value));
    await writeFile(path.join(proofs, 'provenance-win-x64/overlay.patch'), 'nonempty overlay');
    assert.match(run().stderr, /unmodified frozen source tree/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('release collection requires exactly two bound native results and rejects tampering or cross-platform drift', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'ans-release-assets-contract-'));
  const assets = path.join(dir, 'assets'), proofs = path.join(dir, 'proofs');
  await mkdir(assets); await mkdir(proofs);
  const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
  const patch = 'reviewed packaging overlay\n';
  const checks = {entry:true,rootMounted:true,driver:true,csp:true,cspViolations:true,dom:true,preload:true,ipc:true,importDisabled:true,missingConfiguration:true,settingsEntryDisabled:true,envPathMatches:true,console:true,load:true};
  const common = { sourceRef: SOURCE_REF, sourceSha: SOURCE_SHA, overlaySha: 'a'.repeat(40), actualTree: 'b'.repeat(40), lockSha256: 'c'.repeat(64), overlayPatchSha256: hash(patch), builder: '26.15.3' };
  const manifests: { name: string; value: any }[] = [];
  for (const [target, distribution] of [['darwin-arm64', 'mac-arm64'], ['win32-x64', 'win-x64']] as const) {
    const [platform, arch] = target.split('-');
    const file = `${target}.zip`, bytes = Buffer.from(`fixture ${target}`);
    const artifact = { file, size: bytes.length, sha256: hash(bytes) };
    const value = { ...common, platform, arch, smoke: {ok: true, isPackaged: true, platform, arch, checks}, process: {code: 0}, nativeDependencies: {sdkImports: 'PACKAGED_SDK_IMPORTS_OK', codexVersion: 'codex-cli 0.162.1', claudeVersion: 'native fixture'}, artifact };
    const name = `manifest-${target}.json`;
    manifests.push({name,value});
    await writeFile(path.join(assets,file),bytes);
    await writeFile(path.join(assets,name),JSON.stringify(value));
    await writeFile(path.join(assets,`SHA256SUMS-${target}.txt`),`${artifact.sha256}  ${file}\n`);
    const proof = path.join(proofs, `provenance-${distribution}`); await mkdir(proof);
    await writeFile(path.join(proof,'overlay.patch'),patch);
    await writeFile(path.join(proof,'release-provenance.json'),JSON.stringify(common));
  }
  const script = fileURLToPath(new URL('../../src/common/装配/release-assets.mjs', import.meta.url));
  const run = () => spawnSync(process.execPath, [script, assets, proofs], {encoding:'utf8',env:{...process.env,GITHUB_SHA:common.overlaySha}});
  try {
    assert.equal(run().status,0);
    for (const [folder, required, extra, failure] of [
      [assets, 'manifest-win32-x64.json', 'manifest-darwin-x64.json', /Exactly two platform manifests/],
      [assets, 'win32-x64.zip', 'darwin-x64.zip', /Unexpected archive set/],
      [assets, 'SHA256SUMS-win32-x64.txt', 'SHA256SUMS-darwin-x64.txt', /Unexpected platform checksum set/],
      [proofs, 'provenance-win-x64', 'provenance-mac-x64', /Both platform provenance artifacts/],
    ] as const) {
      const present = path.join(folder, required);
      const unexpected = path.join(folder, extra);
      const saved = path.join(dir, required);
      await rename(present, saved);
      assert.match(run().stderr, failure, `missing ${required}`);
      await rename(saved, present);
      if (folder === proofs) await mkdir(unexpected);
      else await copyFile(present, unexpected);
      assert.match(run().stderr, failure, `extra ${extra}`);
      await rm(unexpected, { recursive: true });
    }
    assert.equal(run().status, 0);
    const original = manifests[0];
    for (const change of [{actualTree:'f'.repeat(40)},
      {smoke:{ok:true,isPackaged:false,platform:'darwin',arch:'arm64',checks}},
      {platform:'win32',arch:'x64'},
      {smoke:{ok:true,isPackaged:true,platform:'darwin',arch:'arm64',checks:{...checks,settingsEntryDisabled:false}}},
      {smoke:{ok:true,isPackaged:true,platform:'darwin',arch:'arm64',checks:{...checks,console:false}}}]) {
      await writeFile(path.join(assets,original.name),JSON.stringify({...original.value,...change}));
      assert.notEqual(run().status,0,JSON.stringify(change));
    }
    await writeFile(path.join(assets,original.name),JSON.stringify(original.value));
    await writeFile(path.join(assets,original.value.artifact.file),'tampered archive');
    assert.notEqual(run().status,0);
    await writeFile(path.join(assets,original.value.artifact.file),Buffer.from('fixture darwin-arm64'));
    await writeFile(path.join(proofs,'provenance-win-x64','overlay.patch'),'tampered overlay');
    assert.notEqual(run().status,0);
  } finally { await rm(dir,{recursive:true,force:true}); }
});

// v1.9.1 发布阻断修复条目（allowlist 文件）已随 v1.9.2 冻结源吸收、整批移出活动白名单：该文件与同目录
// 未列名 test/ 文件落 excluded、不随构建树；app/ 未列名仍 fail-closed。断言不放宽。
test('release overlay returns the v1.9.1 blocker-fix allowlist entry to excluded', () => {
  const result = selectOverlay(['test/项目管理/shared/i18n-guard-allowlist.ts',
    'test/项目管理/shared/i18n.test.ts']);
  assert.deepEqual(result.selected, []);
  assert.deepEqual(result.excluded, ['test/项目管理/shared/i18n-guard-allowlist.ts',
    'test/项目管理/shared/i18n.test.ts']);
  // app/desktop/customer-input.ts 已于 B3-1 发布阻断修复按精确路径入列（见第四批用例）；
  // 未列名 app/ 仍 fail-closed。
  assert.throws(() => selectOverlay(['app/desktop/interface.ts']), /Unreviewed production overlay/);
});
