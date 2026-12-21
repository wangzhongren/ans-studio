import type { DirectDelivery, DirectJob, DirectJointDeclaration, DirectJointModule, DirectJointSource, DirectSelfTest } from '../../src/model/direct-delivery.ts';
import type { DurableExecutionContract } from '../../src/model/durable-workflow.ts';
import { DirectPlanError, deriveExecutionContract } from '../../src/pipeline/orchestration/direct-delivery.ts';
import { coversFile, fileDigest, isDigest, portableFilePath, stable } from './direct-delivery-file-store.ts';

function invalid(message: string): never {
  throw new DirectPlanError([{ field: 'objectives', message: 'joint/v1 · ' + message }]);
}

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const file = (input: unknown): input is string => typeof input === 'string' && portableFilePath(input) && !input.endsWith('/');
const key = (path: string) => path.toLowerCase();

function moduleRef(raw: unknown): DirectJointModule {
  if (!object(raw) || !file(raw.path)) invalid('Specify the original delivery path for each module.');
  if (Object.keys(raw).length === 1) return { path: raw.path };
  if (Object.keys(raw).length !== 3 || typeof raw.projectId !== 'string' || !/^launch-[\w-]{43}$/.test(raw.projectId)
    || typeof raw.taskId !== 'string' || !/^direct-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(raw.taskId))
    invalid('Use the approved projectId, original taskId and unmodified delivery path.');
  return { path: raw.path, projectId: raw.projectId, taskId: raw.taskId };
}

/** JSON.parse alone would silently keep the last duplicate property. Count keys
 * in the bounded wire text as well as in the validated, flat object shapes. */
function declaration(text: string): DirectJointDeclaration {
  if (!text.startsWith('joint/v1 ') || text.length > 2048) invalid('Unsupported declaration version or length.');
  const body = text.slice(9);
  let raw: unknown;
  try { raw = JSON.parse(body); } catch { invalid('Expected a JSON object after the version.'); }
  if (!object(raw) || Object.keys(raw).length !== 4 || typeof raw.criterionId !== 'string'
    || typeof raw.workItemId !== 'string' || !file(raw.entry) || !Array.isArray(raw.modules) || !raw.modules.length)
    invalid('Expected only criterionId, workItemId, entry and non-empty modules.');
  const modules = raw.modules.map(moduleRef);
  const wireKeys = [...body.matchAll(/"(?:[^"\\]|\\.)*"\s*:?/g)].filter(token => token[0].endsWith(':')).length;
  if (wireKeys !== 4 + modules.reduce((n, mod) => n + Object.keys(mod).length, 0)) invalid('Duplicate declaration fields.');
  return { criterionId: raw.criterionId, workItemId: raw.workItemId, entry: raw.entry, modules };
}

export function jointDeclarations(contract: DurableExecutionContract, previous?: DurableExecutionContract): DirectJointDeclaration[] {
  const rows = contract.objectives.filter(text => /^joint\//.test(text)).map(declaration);
  const names = new Map<string, string>();
  const entries = new Set(rows.map(row => key(row.entry)));
  const ids = new Set<string>();
  for (const row of rows) {
    const criteria = contract.acceptance.filter(rule => rule.id === row.criterionId);
    const rule = criteria[0];
    const work = contract.workItems.filter(item => item.id === row.workItemId);
    const item = work[0];
    if (ids.has(row.criterionId) || criteria.length !== 1 || rule?.capability !== 'module-shell' || rule.stage !== 'A11'
      || rule.source !== 'task-command' || rule.workItemId !== row.workItemId || work.length !== 1 || !item
      || !coversFile(row.entry, item.paths) || !contract.roles.some(role => role.id === item.roleId && coversFile(row.entry, role.writePaths)))
      invalid('Bind one approved self-test criterion, work item and entry.');
    ids.add(row.criterionId);
    const paths = new Set<string>();
    for (const mod of row.modules) {
      const path = key(mod.path);
      const prior = names.get(path);
      if (entries.has(path) || paths.has(path) || prior && prior !== stable(mod)) invalid('Conflicting entry, module path or source.');
      paths.add(path);
      names.set(path, stable(mod));
      const local = contract.roles.some(role => coversFile(path, role.writePaths.map(key)));
      if (mod.projectId && local) invalid('An external module overlaps a local write scope.');
    }
  }
  if (previous && jointDeclarations(previous).some(row => !ids.has(row.criterionId))) invalid('A previous joint criterion is missing from the revision.');
  return rows;
}

function jointDigest(value: DirectDelivery, job: DirectJob, test: DirectSelfTest,
  sources: readonly DirectJointSource[], criterionIds: readonly string[]) {
  const { joint: _joint, ...observation } = test;
  return fileDigest(stable(['joint/v1', value.id, value.identity, value.revisionId, value.contract?.digest, job.id, job.itemId,
    job.role, job.binding, criterionIds, sources, observation]));
}

/** Called only by the host with the original observation, never from the model's reply. */
export function bindJointTest(value: DirectDelivery, job: DirectJob, test: DirectSelfTest,
  sources: readonly DirectJointSource[]): DirectSelfTest {
  const declarations = value.contract && jointDeclarations(value.contract.value).filter(row => row.workItemId === job.itemId);
  if (!declarations?.length) return test;
  const criterionIds = declarations.filter(row => test.commandEvidence?.entries.some(entry => entry.path === row.entry)).map(row => row.criterionId);
  return { ...test, joint: { sources, criterionIds, digest: jointDigest(value, job, test, sources, criterionIds) } };
}

function sourcesMatch(value: DirectDelivery, declarations: readonly DirectJointDeclaration[], sources: readonly DirectJointSource[]) {
  const required = new Map(declarations.flatMap(row => row.modules.filter(mod => mod.projectId).map(mod => [mod.path, mod] as const)));
  if (required.size !== sources.length) return false;
  for (const source of sources) {
    const mod = required.get(source.path);
    if (!mod || !required.delete(source.path) || source.projectId !== mod.projectId || source.taskId !== mod.taskId
      || !source.identity || source.identity === value.identity || source.taskId === value.id || !value.sharedContract
      || stable(source.sharedContract) !== stable(value.sharedContract) || !isDigest(value.sharedContract.digest)
      || !isDigest(source.contractDigest) || !isDigest(source.authorizationDigest) || !isDigest(source.candidateId)
      || !isDigest(source.sha256) || source.status !== 'candidate' && source.status !== 'delivered') return false;
  }
  return true;
}

export function jointExecutionChecks(value: DirectDelivery) {
  if (!value.contract) return;
  const declarations = jointDeclarations(value.contract.value);
  if (!declarations.length) return;
  const verified = new Set<DirectSelfTest>();
  if (value.selfTestProfile !== 'worker-test/v1' || deriveExecutionContract(value.contract.value).contractSha256 !== value.contract.digest)
    invalid('Joint evidence requires the current approved behavior-test contract.');
  // A rerun against a formally delivered source retires the earlier candidate
  // proof without deleting either observation. Never combine two manifests.
  const manifests = new Map<string, string>();
  for (const job of [...value.jobs].reverse()) {
    if (job.kind !== 'worker' || job.status !== 'done' || !job.itemId || !job.binding
      || job.contractDigest !== value.contract.digest || job.revisionId !== value.revisionId
      || stable(job.binding) !== stable(job.workerReceipt?.binding)) continue;
    const rules = declarations.filter(row => row.workItemId === job.itemId);
    if (!rules.length) continue;
    for (const test of [...(job.tests ?? [])].reverse()) {
      const stamp = test.joint;
      if (!stamp || !test.commandEvidence?.entries.length || !job.corrections && test.turnId !== job.turnId
        || !sourcesMatch(value, rules, stamp.sources)
        || stamp.digest !== jointDigest(value, job, test, stamp.sources, stamp.criterionIds)) continue;
      const manifest = stable(stamp.sources);
      if (!manifests.has(job.itemId)) manifests.set(job.itemId, manifest);
      if (manifests.get(job.itemId) !== manifest || !test.output?.stdout.trim()
        || test.output.stdoutTruncated !== false || test.output.stderrTruncated !== false) continue;
      verified.add(test);
    }
  }
  return { declarations, verified };
}
