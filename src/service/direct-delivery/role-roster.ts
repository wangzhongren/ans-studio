import type { DirectDelivery, DirectRoleRoster } from '../../model/direct-delivery.ts';
import type { DurableExecutionContractRole } from '../../model/durable-workflow.ts';
import { deriveExecutionContract } from '../durable-workflow/execution-contract.ts';
import { DirectPlanError } from './reports.ts';

type Roles = readonly DurableExecutionContractRole[];

const covers = (scope: string, file: string) => scope === file || scope.endsWith('/') && file.startsWith(scope);

function overlaps(first: string, second: string): boolean {
  const a = first.toLowerCase().replace(/\/$/, '');
  const b = second.toLowerCase().replace(/\/$/, '');
  return a === b || a.startsWith(b + '/') || b.startsWith(a + '/');
}

export function approvedRosterFrom(value: DirectDelivery): DirectRoleRoster | undefined {
  if (value.approvedRoleRoster) return value.approvedRoleRoster;
  const contracts = [value.contract, ...(value.superseded ?? []).slice().reverse().map(row => row.contract)];
  const signed = contracts.find(contract => contract?.decisionId
    && value.decisions.some(decision => decision.id === contract.decisionId && decision.option === 'approve')
    && deriveExecutionContract(contract.value).contractSha256 === contract.digest);
  if (!signed?.decisionId) return;
  return { roles: signed.value.roles,
    source: { deliveryId: value.id, contractDigest: signed.digest, decisionId: signed.decisionId } };
}

export function alignTaskRoles(draft: NonNullable<DirectDelivery['draft']>, existing: Roles): NonNullable<DirectDelivery['draft']> {
  const duties = new Map(existing.map(role => [role.id, role.duty]));
  if (!draft.contract.roles.some(role => duties.has(role.id) && duties.get(role.id) !== role.duty)) return draft;
  const contract = { ...draft.contract, roles: draft.contract.roles.map(role => ({ ...role, duty: duties.get(role.id) ?? role.duty })) };
  return { contract, digest: deriveExecutionContract(contract).contractSha256 };
}

export function reusesApprovedRoles(existing: Roles, planned: Roles): boolean {
  const pathsByRole = new Map(existing.map(role => [role.id, role.writePaths]));
  return planned.every(role => {
    const paths = pathsByRole.get(role.id);
    return paths && role.writePaths.every(file => paths.some(scope => covers(scope, file)));
  });
}

// Task scopes are subsets. A permanent permission is removed only when the new contract moves its whole scope.
export function applyRosterChanges(existing: Roles, planned: Roles): Roles {
  const incoming = planned.flatMap((role, index) => role.writePaths.map(scope => ({ id: role.id, index, scope })));
  const combined = existing.map(role => ({ ...role, writePaths: role.writePaths.filter(scope => {
    const claims = incoming.filter(next => overlaps(scope, next.scope));
    for (const claim of claims) {
      if (covers(claim.scope, scope) || claim.id === role.id && covers(scope, claim.scope)) continue;
      throw new DirectPlanError([{ field: `roles[${claim.index}].writePaths`,
        message: `${claim.scope} 与已批准给 ${role.id} 的 ${scope} 重叠。请沿用原属主，或在契约中明确移交整个写域。` }]);
    }
    return !claims.some(claim => claim.id !== role.id && covers(claim.scope, scope));
  }) }));
  for (const role of planned) {
    const old = combined.find(row => row.id === role.id);
    if (old) {
      const all = [...new Set([...old.writePaths, ...role.writePaths])];
      old.writePaths = all.filter(file => !all.some(scope => scope !== file && covers(scope, file)));
    } else combined.push({ ...role, writePaths: [...role.writePaths] });
  }
  return combined.filter(role => role.writePaths.length);
}

export function rosterChangeDetails(existing: Roles, next: Roles): string[] {
  const oldById = new Map(existing.map(role => [role.id, role.writePaths]));
  const newById = new Map(next.map(role => [role.id, role.writePaths]));
  const additions = next.flatMap(role => {
    const old = oldById.get(role.id);
    if (!old) return [`新增 ${role.id} · ${role.writePaths.join(', ')}`];
    return role.writePaths.filter(file => !old.includes(file)).map(file => `${role.id} 新增写域 · ${file}`);
  });
  const removals = existing.flatMap(role => role.writePaths.filter(file => !newById.get(role.id)?.includes(file))
    .map(file => `${role.id} 移除写域 · ${file}`));
  return [...additions, ...removals];
}
