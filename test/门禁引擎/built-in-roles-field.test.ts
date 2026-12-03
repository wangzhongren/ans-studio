// 门禁引擎测试：ProjectConfig.builtInRoles（会话式入口闸）对解析逻辑是惰性的
// 门禁引擎本身不消费该字段（仅数据）；resolveRole 对未登记角色仍照旧下沉为 built-in-governance。
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ProjectConfig } from "../../src/model/role.ts";
import { EXECUTION_CONTRACT_GOVERNANCE_PROFILE } from "../../src/model/role.ts";
import { builtInRoleModuleOf, listProject, resolveGovernanceRole, resolveRole } from "../../src/service/role/resolve-role.ts";
import { resolveBoundary } from "../../src/service/boundary/resolve-boundary.ts";

const ROOT = mkdtempSync(join(tmpdir(), "builtin-roles-"));
const PROJ = join(ROOT, "proj");
const SKILL = join(ROOT, "skill");
mkdirSync(PROJ, { recursive: true });
mkdirSync(SKILL, { recursive: true });

after(() => {
  try {
    rmSync(ROOT, { recursive: true, force: true });
  } catch {
    /* 忽略 */
  }
});

test("builtInRoles：声明 su 不改变 resolveRole 的解析结果（仍下沉为内置治理角色且不抛错）", async () => {
  const project: ProjectConfig = {
    projectRoot: PROJ,
    skillRoot: SKILL,
    roles: { 编排: { card: "role-card.md", boundary: "boundary.md" } }, // 不含 su
    builtInRoles: ["su"],
  };
  const role = await resolveRole("su", project);
  assert.equal(role.kind, "built-in-governance");
  assert.equal(role.location.card, "");
});

test("builtInRoles：未设置时行为不变——未登记角色照样下沉为内置治理角色", async () => {
  const project: ProjectConfig = {
    projectRoot: PROJ,
    skillRoot: SKILL,
    roles: {},
  };
  const role = await resolveRole("su", project);
  assert.equal(role.kind, "built-in-governance");
  assert.equal(role.location.card, "");
});

test("执行契约只枚举三角色，退役角色卡与自报的角色配置均无法恢复会话", async () => {
  const projectRoot = join(ROOT, "contract-project");
  const roleDir = join(projectRoot, "角色卡", "Nominator");
  mkdirSync(roleDir, { recursive: true });
  const card = "角色卡/Nominator/role-card.md";
  const boundary = "角色卡/Nominator/boundary.yaml";
  const originalCard = "原人事角色卡历史原件\n";
  writeFileSync(join(projectRoot, card), originalCard, "utf8");
  writeFileSync(join(projectRoot, boundary), "entries: []\n", "utf8");
  const profile = EXECUTION_CONTRACT_GOVERNANCE_PROFILE;
  const listing = await listProject(projectRoot, profile);
  assert.deepEqual(listing.roles.map((role) => [role.roleId, role.displayName, role.builtIn]), [
    ["chief", "规划", true],
    ["convener", "执行", true],
    ["verifier", "验收", true],
  ]);
  assert.equal(listing.primaryRoleId, "chief");
  assert.equal(resolveGovernanceRole(listing).roleId, "chief");
  const project: ProjectConfig = {
    projectRoot,
    skillRoot: SKILL,
    governanceRoleProfile: profile,
    roles: { Nominator: { card, boundary }, Chief: { card, boundary } },
    builtInRoles: ["nominator", "product"],
  };
  for (const id of ["Nominator", "nominator", "product", "rapporteur", "liaison", "su"]) {
    assert.equal(builtInRoleModuleOf(id, profile), undefined);
    assert.throws(() => resolveGovernanceRole(listing, { roleId: id }));
    const staleContext = { ...project, documentContext: { runId: "old-run" } };
    await assert.rejects(resolveRole(id, staleContext), /已退役/);
    const retiredBoundary = await resolveBoundary(id, staleContext);
    assert.equal(retiredBoundary.acceptance.accepted, false);
    assert.match(retiredBoundary.parseError ?? "", /已退役/);
    assert.deepEqual(retiredBoundary.entries, []);
  }
  await assert.rejects(resolveRole("Chief", project), /保留的内置角色名/);
  assert.match((await resolveBoundary("Chief", project)).parseError ?? "", /保留的内置角色名/);
  assert.equal((await resolveRole("chief", project)).kind, "built-in-governance");
  assert.equal(readFileSync(join(projectRoot, card), "utf8"), originalCard);
});
