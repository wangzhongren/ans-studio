import type { DirectDelivery, DirectJointDeclaration, DirectJointSource } from '../../src/model/direct-delivery.ts';
import { approvedRosterFrom, deliveryVerificationDigest, deriveExecutionContract, roleRosterDigest, verificationFormat } from '../../src/pipeline/orchestration/direct-delivery.ts';
import { frozenAuthors } from './direct-delivery-change.ts';
import { checkInventory, coversFile, deliveredModuleMatches, fileDigest, FileDeliveryError, isDigest, localFilePathAllowed, portableFilePath,
  requireFileCondition, stable, type FileEntry } from './direct-delivery-file-store.ts';
import { directFileDeliveryDigest, type createDirectFilePort } from './direct-delivery-files.ts';
import { jointDeclarations } from './direct-delivery-joint-proof-data.ts';
import { withJointCommit } from './direct-delivery-joint-source-lock.ts';
import type { JointBundle } from './direct-delivery-joint-source-workspace.ts';
import type { ContractScope, SharedContracts } from './shared-contract.ts';

type Dependencies = {
  contracts: SharedContracts;
  files: Pick<ReturnType<typeof createDirectFilePort>, 'readJointModule'>;
  scope?: (identity: string) => ContractScope | undefined;
  lookup: (root: string, identity: string, taskId: string) => DirectDelivery | undefined;
  verifySource?: (task: DirectDelivery, active: () => boolean) => Promise<void>;
};

function authorized(ok: unknown): asserts ok {
  requireFileCondition(ok, 'joint-source-denied', 'Every participating project needs current authorization from the same client and matching pinned contract bindings.');
}

function approved(task: DirectDelivery) {
  const contract = task.contract;
  authorized(contract && deriveExecutionContract(contract.value).contractSha256 === contract.digest);
  if (contract.roleReuse) {
    const roster = approvedRosterFrom(task);
    authorized(roster && stable({ ...roster.source, rosterDigest: roleRosterDigest(roster) }) === stable(contract.roleReuse)
      && contract.value.roles.every(role => {
        const prior = roster.roles.find(row => row.id === role.id);
        return prior && role.writePaths.every(file => coversFile(file, prior.writePaths));
      }));
  } else {
    authorized(contract.decisionId && task.decisions.some(row => row.id === contract.decisionId
      && ['approve', 'approve-change'].includes(row.option)));
  }
  return contract;
}

// No directory grant, baseline file, generated artifact or test entry is a
// business module by itself. Require an explicit scope and a settled author.
function businessModule(task: DirectDelivery, name: string) {
  const contract = approved(task);
  const items = contract.value.workItems.filter(item => coversFile(name, item.paths));
  const owners = contract.value.roles.filter(role => coversFile(name, role.writePaths));
  const assigned = items.some(item => item.paths.includes(name));
  const inspected = contract.value.acceptance.some(rule => rule.capability === 'module-inspection' && rule.paths?.includes(name));
  const explicit = assigned || inspected;
  const test = task.jobs.some(job => job.testPaths?.includes(name) || job.tests?.some(test => test.inputPath === name
    || test.commandEvidence?.entries.some(entry => entry.path === name)))
    || jointDeclarations(contract.value).some(row => row.entry === name);
  requireFileCondition(explicit && !test && owners.length === 1 && items.length && items.every(item => item.roleId === owners[0]!.id)
    && portableFilePath(name) && !name.split('/').some(segment => segment.startsWith('.'))
    && !/(^|[/_.-])(?:__tests__|tests?|specs?|fixtures?|mocks?|stubs?|benchmarks?|logs?|docs?|secrets?|tokens?|credentials?|passwords?|private|keys?|config|settings|evidence|audit|internal-state|build|dist)(?:[/_.-]|$)/i.test(name)
    && !/(?:Test|Tests|Spec|Mock|Stub|Fixture)\.[^.]+$|(?:^|\/)(?:test|spec|fixture|stub|mock)[A-Z]/.test(name)
    && (!/[^\x00-\x7f]/.test(name) || assigned && inspected)
    && /\.(?:[cm]?[jt]sx?|py|rb|go|java|kt|scala|c|cpp|cc|h|hpp|rs|cs|fs|swift|php|lua|dart|gd|vue|svelte|ex|exs|r|jl|hs|clj|elm|zig)$/i.test(name)
    && localFilePathAllowed(task.projectRoot, name),
  'joint-source-restricted', 'Only approved, explicitly classified business modules are eligible. Test files, private files and links are excluded.');
  const frozen = task.integrated!;
  const file = frozen.snapshot.files.find(file => file.path === name);
  const author = frozenAuthors(task).filter(row => row.workerReceipt!.changes.some(change => change.path === name)).at(-1);
  requireFileCondition(file && isDigest(file.sha256) && author && author.role === owners[0]!.id
    && frozen.snapshot.id === fileDigest(stable({ operationId: frozen.snapshot.operationId, files: frozen.snapshot.files }))
    && stable(author.binding) === stable(author.workerReceipt!.binding)
    && author.workerReceipt!.changes.some(change => change.path === name && change.after === file.sha256)
    && author.writes?.filter(write => write.path === name && write.outcome === 'succeeded').at(-1)?.digest === file.sha256
    && items.some(item => frozen.itemIds.includes(item.id)) && task.base?.files.find(row => row.path === name)?.sha256 !== file.sha256,
  'joint-source-provenance', 'Missing a matching author handback or write receipt for the frozen module.');
  return { file, author: author.workerReceipt! };
}

function delivered(task: DirectDelivery, file: FileEntry) {
  const { verification, publication, receipt, contract } = task;
  requireFileCondition(publication?.decisionId && contract && receipt && verification && verificationFormat(task) !== 'invalid'
    && verification.candidate === task.integrated!.snapshot.id && publication.snapshot.candidateId === verification.candidate
    && publication.snapshot.baselineId === task.base!.id
    && task.decisions.some(row => row.id === publication.decisionId && row.option === 'approve')
    && publication.reportDigest === deliveryVerificationDigest(verification, task.acceptedMissing, publication.artifacts)
    && publication.digest === directFileDeliveryDigest(task.id, contract.digest, publication.reportDigest, publication.snapshot)
    && publication.snapshot.changes.some(row => row.path === file.path && row.after === file.sha256)
    && receipt.files.includes(file.path) && isDigest(receipt.digest) && deliveredModuleMatches(task.projectRoot, file),
  'joint-source-delivery', 'The delivered file does not match the frozen source or its publication receipt.');
}

export function createJointSources({ contracts, files, scope, lookup, verifySource }: Dependencies) {
  function resolve(value: DirectDelivery, declarations: readonly DirectJointDeclaration[]) {
    const modules = declarations.flatMap(row => row.modules).filter(row => row.projectId || row.taskId);
    if (!modules.length) return [];
    const contract = approved(value);
    const approvedItems = jointDeclarations(contract.value);
    authorized(declarations.every(row => approvedItems.some(item => stable(item) === stable(row))));
    const access = scope?.(value.identity);
    authorized(access && access.target === value.identity && access.roots);
    const reader = contracts.jointBinding(value, access);
    const paths = new Map<string, string>();
    const local = [...contract.value.roles.flatMap(role => role.writePaths),
      ...(value.integrated?.snapshot.files ?? value.base?.files ?? []).map(file => file.path)];
    const entries = modules.flatMap(module => {
      const { projectId, taskId, path } = module;
      authorized(projectId && taskId && portableFilePath(path));
      const matches = [...access.projects].filter(([, id]) => id === projectId);
      authorized(matches.length === 1 && matches[0]![0] !== value.identity);
      const identity = matches[0]![0];
      const root = access.roots!.get(identity);
      authorized(root && root !== value.projectRoot);
      const key = path.toLowerCase();
      if (paths.get(key) === stable(module)) return [];
      requireFileCondition(!paths.has(key) && !local.some(file => {
        const name = file.toLowerCase().replace(/\/$/, '');
        return name === key || key.startsWith(name + '/') || name.startsWith(key + '/');
      }), 'joint-source-conflict', 'The input is ambiguous or conflicts with a local path.');
      paths.set(key, stable(module));
      return [{ root, identity, projectId, taskId, path }];
    });
    const resolved = entries.sort((a, b) => a.identity < b.identity ? -1 : a.identity > b.identity ? 1 : 0)
      .map(({ root, identity, projectId, taskId, path }) => {
        const task = lookup(root, identity, taskId);
        authorized(task && task.id === taskId && task.identity === identity && task.projectRoot === root && task.closed !== 'canceled');
        const member = contracts.jointBinding(task, { ...access, target: identity });
        authorized(reader.owner === member.owner && stable(reader.sharedContract) === stable(member.sharedContract));
        requireFileCondition(task.base && task.integrated && task.contract && !task.change && !task.queuedChangeInputs?.length
          && task.contract.value.workItems.every(item => task.integrated!.itemIds.includes(item.id))
          && !task.jobs.some(row => row.contractDigest === task.contract!.digest && row.revisionId === task.revisionId
            && ['worker', 'integration', 'baseline'].includes(row.kind) && row.status !== 'done'),
        'joint-source-pending', 'Waiting for the source task to finish integration and freeze its candidate.');
        const { file, author } = businessModule(task, path);
        if (task.closed === 'delivered') delivered(task, file);
        const participants = [value.identity, reader.owner, identity].map(id => [id, access.projects.get(id)]);
        const authorization = (receipt?: string) => fileDigest(stable([access.client, ...participants,
          reader.epoch, member.epoch, receipt, author.id]));
        const authorizationDigest = authorization(task.receipt?.digest);
        const source: DirectJointSource = { path, projectId, taskId, identity, authorizationDigest,
          ...(task.revisionId ? { revisionId: task.revisionId } : {}), contractDigest: task.contract.digest,
          candidateId: task.integrated.snapshot.id, status: task.closed ?? 'candidate', sha256: file.sha256,
          sharedContract: reader.sharedContract };
        return { task, file, author, source, owner: reader.owner, authorization };
      });
    // Apply the same resource bounds as staging. Prompt limits apply to sent fragments only.
    checkInventory(resolved.map(row => row.file));
    return resolved;
  }

  function current(value: DirectDelivery, declarations: readonly DirectJointDeclaration[], sources: readonly DirectJointSource[]) {
    try {
      return stable(resolve(value, declarations).map(row => stable(row.source)).sort()) === stable(sources.map(stable).sort());
    }
    catch { return false; }
  }

  return {
    current,
    // A fresh read must verify the publication first. Never accept the interrupted
    // result. Only classify whether a new run can use the same frozen modules.
    promoted(value: DirectDelivery, declarations: readonly DirectJointDeclaration[],
      previousSources: readonly DirectJointSource[], latestSources: readonly DirectJointSource[]): boolean {
      try {
        const selection = resolve(value, declarations);
        if (selection.length !== previousSources.length || selection.length !== latestSources.length) return false;
        const previous = new Map(previousSources.map(row => [row.path, row]));
        const latest = new Map(latestSources.map(row => [row.path, row]));
        let changed = false;
        for (const { source, authorization } of selection) {
          const before = previous.get(source.path);
          if (!before || stable(source) !== stable(latest.get(source.path))) return false;
          if (stable(before) === stable(source)) continue;
          // Recompute the original candidate binding with the receipt slot empty.
          // A new epoch, author, project or client cannot inherit that grant.
          if (source.status !== 'delivered' || stable(before) !== stable({ ...source,
            status: 'candidate', authorizationDigest: authorization() })) return false;
          changed = true;
        }
        return changed;
      } catch { return false; }
    },
    async read(value: DirectDelivery, declarations: readonly DirectJointDeclaration[], active: () => boolean,
      purpose?: 'verification'): Promise<JointBundle> {
      authorized(active());
      const selection = resolve(value, declarations);
      // Workers still receive the original whole-source prompt. A verifier-only
      // bundle must never be staged into a worker's workspace.
      if (purpose !== 'verification') {
        requireFileCondition(selection.reduce((n, row) => n + row.file.size, 0) <= 256 * 1024,
          'joint-source-budget', 'The complete source exceeds the worker evidence limit.');
        requireFileCondition(selection.every(row => row.file.size <= 64 * 1024),
          'joint-source-unavailable', 'The module exceeds the worker evidence limit.');
      }
      const sources = selection.map(row => row.source);
      const evidence: JointBundle['evidence'] = [];
      const valid = () => active() && current(value, declarations, sources);
      for (const { task, file, author } of selection) {
        if (task.closed === 'delivered' && ['v2', 'v3'].includes(verificationFormat(task))) {
          authorized(verifySource && valid());
          await verifySource(task, valid);
          authorized(valid());
        }
        const result = await files.readJointModule(task, file, author, valid);
        if (!result.ok) throw new FileDeliveryError(result.code, 'Could not verify the source snapshot, handback or publication receipt.');
        evidence.push(result.value);
      }
      authorized(valid());
      const items = value.contract?.value.workItems.filter(item => declarations.every(row => row.workItemId === item.id));
      const accepts: JointBundle['accepts'] = binding => !purpose && binding.deliveryId === value.id && binding.projectRoot === value.projectRoot
        && binding.baseId === value.integrated?.snapshot.id && items?.length === 1
        && binding.paths.every(path => coversFile(path, items[0]!.paths));
      return { sources, evidence, current: valid, accepts };
    },

    async commit<T>(value: DirectDelivery, declarations: readonly DirectJointDeclaration[], sources: readonly DirectJointSource[],
      run: () => Promise<T>): Promise<T> {
      const selection = resolve(value, declarations);
      authorized(sources.every(source => source.status === 'delivered'));
      const projects = selection.flatMap(row => [value.identity, row.owner, row.source.identity]);
      return withJointCommit(projects, async () => {
        authorized(current(value, declarations, sources));
        return run();
      });
    },
  };
}
