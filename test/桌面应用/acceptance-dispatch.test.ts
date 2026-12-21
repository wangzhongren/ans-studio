import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { DirectDelivery, DirectJointDeclaration, DirectJointSource } from '../../src/model/direct-delivery.ts';
import type { DurableExecutionContract, DurableResult } from '../../src/model/durable-workflow.ts';
import { deliveryVerificationDigest, deriveExecutionContract } from '../../src/pipeline/orchestration/direct-delivery.ts';
import { createDirectFilePort, directFileDeliveryDigest } from '../../app/desktop/direct-delivery-files.ts';
import { fileDigest } from '../../app/desktop/direct-delivery-file-store.ts';
import { SharedContracts, type ContractScope } from '../../app/desktop/shared-contract.ts';
import { createJointSources } from '../../app/desktop/direct-delivery-joint-source.ts';
import { withJointCommit } from '../../app/desktop/direct-delivery-joint-source-lock.ts';
import { externalAiWorkspaceIdentity } from '../../app/desktop/external-ai-launch-protocol.ts';

const active = () => true;
function ok<T>(result: DurableResult<T>) {
  assert.ok(result.ok, JSON.stringify(result));
  return result.value;
}
const script = 'integration.cjs';
const implementation = 'module.exports = n => n * 3;\n';
const moduleName = 'triple.cjs';
const check = "const fn = require('./triple.cjs'); const result = fn(7); require('node:assert').equal(result, 21); console.log(result);";

async function setup(t: TestContext, name = moduleName) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'jf-')));
  const profile = path.join(root, 'data');
  await fs.mkdir(profile);
  const contracts = new SharedContracts(profile);
  t.after(async () => { contracts.close(); await fs.rm(root, { recursive: true, force: true }); });
  const projects = new Map<string, string>();
  const roots = new Map<string, string>();
  const tasks = new Map<string, DirectDelivery>();
  const client = { id: 'authorized' };
  const scope = (target: string): ContractScope => ({ target, projects, roots, client: client.id });
  const port = () => createDirectFilePort(profile, { windowsLocalAppData: root });
  const files = port();
  const lookup = (root: string, identity: string, id: string) => {
    const v = tasks.get(id);
    return v?.projectRoot === root && v.identity === identity ? v : undefined;
  };
  const joint = createJointSources({ contracts, scope, files, lookup });
  async function task(label: string, file: string) {
    const projectRoot = path.join(root, label);
    await fs.mkdir(projectRoot);
    const identity = externalAiWorkspaceIdentity(projectRoot)!.identity;
    const id = 'direct-' + randomUUID();
    const projectId = 'launch-' + label.repeat(43);
    projects.set(identity, projectId);
    roots.set(identity, projectRoot);
    const value: DurableExecutionContract = {
      schemaVersion: 1, objectives: ['Implement'], outOfScope: [],
      roles: [{ id: 'maker', duty: 'Implement', writePaths: [file] }],
      workItems: [{ id: 'build', roleId: 'maker', paths: [file], dependsOn: [] }],
      acceptance: [{ id: 'AC-1', behavior: 'check', stage: 'A11', capability: 'module-shell', source: 'task-command',
        evidence: ['command-receipt'], workItemId: 'build' },
      { id: 'AC-2', behavior: 'inspect', stage: 'A12b', capability: 'module-inspection', source: 'candidate-file', evidence: ['file'], paths: [file] }],
    };
    const base = ok(await files.prepareBaseline({ projectRoot, deliveryId: id, operationId: 'base' }, active));
    const task: DirectDelivery = { projectRoot, identity, id, requestId: 'order', runtime: 'claude', inputs: [], jobs: [],
      decisions: [{ id: 'plan', option: 'approve', actor: 'customer', at: new Date().toISOString() }], base,
      contract: { value, decisionId: 'plan', digest: deriveExecutionContract(value).contractSha256 },
      integrated: { snapshot: base, itemIds: [] } };
    tasks.set(id, task);
    return task;
  }
  const publisher = await task('P', 'api.cjs');
  const reader = await task('R', script);
  const source = await task('M', name);
  const publish = (version: string) => contracts.call({ name: 'ans_publish_contract', arguments: { contractId: 'api',
    projectId: projects.get(publisher.identity)!, version, body: 'Multiply by three' } }, scope(publisher.identity), () => undefined) as DirectJointSource['sharedContract'];
  const bind = (task: DirectDelivery, pin: DirectJointSource['sharedContract']) => contracts.call({ name: 'ans_bind_contract',
    arguments: { projectId: projects.get(task.identity)!, ...pin } }, scope(task.identity), () => undefined);
  const pin = publish('v1');
  for (const task of [reader, source]) {
    bind(task, pin);
    contracts.reserve(task.identity, task.requestId, scope(task.identity));
    contracts.attach(task, marker => { task.sharedContract = marker; });
  }
  const declare = (reader: DirectDelivery, source: DirectDelivery, input: string, entry: string): DirectJointDeclaration[] => {
    const declaration = { criterionId: 'AC-1', workItemId: 'build', entry,
      modules: [{ path: input, projectId: projects.get(source.identity)!, taskId: source.id }] };
    const previous = reader.contract!.value;
    const paths = [...new Set([...previous.workItems[0]!.paths, entry])];
    const value = { ...previous, objectives: ['joint/v1 ' + JSON.stringify(declaration)],
      roles: [{ ...previous.roles[0]!, writePaths: paths }], workItems: [{ ...previous.workItems[0]!, paths }] };
    reader.contract = { ...reader.contract!, value, digest: deriveExecutionContract(value).contractSha256 };
    return [declaration];
  };
  const declarations = declare(reader, source, name, script);
  const prepare = (task: DirectDelivery, file: string, id: string) => ({ projectRoot: task.projectRoot, deliveryId: task.id,
    taskId: id, operationId: id, paths: [file], base: task.base! });
  const build = async (task: DirectDelivery, file: string) => {
    const order = prepare(task, file, 'worker');
    const binding = ok(await files.prepareWorker(order, active));
    const target = path.join(binding.workspaceRoot, file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, implementation);
    const writes = [{ id: 'write', path: file, outcome: 'succeeded', digest: fileDigest(implementation) }];
    const workerReceipt = ok(await files.settleWorker({ binding, base: order.base, expectedWrites: writes }, active));
    const snapshot = ok(await files.integrate({ ...order, operationId: 'merge', workers: [workerReceipt] }, active));
    task.integrated = { snapshot, itemIds: ['build'] };
    const job = { status: 'done' as const, attempt: 1, baseId: order.base.id, contractDigest: task.contract!.digest, title: 'build' };
    task.jobs.push({ ...job, id: 'worker', role: 'maker', kind: 'worker', itemId: 'build', binding, workerReceipt, writes },
      { ...job, id: 'merge', role: 'execution', kind: 'integration', workerIds: ['worker'] });
  };
  const deliver = async () => {
    const candidate = source.integrated!.snapshot;
    const input = { projectRoot: source.projectRoot, deliveryId: source.id, candidate, baseline: source.base!, writePaths: [name] };
    const snapshot = ok(await files.preview(input));
    source.verification = { candidate: candidate.id, summary: 'checked', rows: [{ id: 'AC-1', detail: 'checked', status: 'pass' }] };
    const reportDigest = deliveryVerificationDigest(source.verification, undefined);
    const digest = directFileDeliveryDigest(source.id, source.contract!.digest, reportDigest, snapshot);
    const approval = { id: 'publish', digest };
    source.publication = { decisionId: approval.id, snapshot, reportDigest, digest };
    source.decisions.push({ id: approval.id, option: 'approve', actor: 'customer', at: new Date().toISOString() });
    const receipt = ok(await files.publish({ ...input, approval, snapshot, contractSha256: source.contract!.digest, reportSha256: reportDigest }, active));
    source.closed = 'delivered';
    source.receipt = { digest: receipt.id, summary: 'done', files: receipt.files };
  };
  const read = () => joint.read(reader, declarations, active);
  return { reader, source, publisher, projects, roots, client, scope, contracts, lookup, files, port, joint, read, declarations,
    publish, bind, pin, declare, prepare, build, deliver, worker: prepare(reader, script, 'integrator') };
}

test('JF J2–J4 · frozen input, original worker, actual execution, local-only handback, delivered recheck', async t => {
  const { read, build, source, reader, joint, files, worker, declarations, deliver } = await setup(t);
  await assert.rejects(read, { code: 'joint-source-pending' });
  await build(source, moduleName);
  const bundle = await read();
  assert.equal(bundle.sources[0]!.status, 'candidate');
  assert.equal(bundle.evidence[0]!.text, implementation);
  await assert.rejects(joint.commit(reader, declarations, bundle.sources, async () => assert.fail()));
  const binding = ok(await files.prepareWorker(worker, active));
  ok(await files.stageJoint(binding, bundle, active));
  assert.equal((await files.stageJoint(binding, bundle, active)).ok, false);
  const cwd = binding.workspaceRoot;
  assert.equal((await fs.stat(path.join(cwd, moduleName))).mode & 0o222, 0);
  await fs.writeFile(path.join(cwd, script), check);
  ok(await files.checkJoint(binding, bundle, active));
  assert.equal(execFileSync(process.execPath, [script], { cwd, windowsHide: true, encoding: 'utf8' }).trim(), '21');
  ok(await files.checkJoint(binding, bundle, active));
  assert.equal((await files.checkJoint({ ...binding, workspaceRoot: source.projectRoot }, bundle, active)).ok, false);
  const settle = () => files.settleWorker({ binding, base: worker.base, expectedWrites: [{ path: script, digest: fileDigest(check) }] }, active);
  assert.equal((await settle()).ok, false);
  ok(await files.clearJoint(binding, bundle, active));
  assert.deepEqual(await fs.readdir(cwd), [script]);
  const local = ok(await settle());
  assert.deepEqual(local.changes.map(change => change.path), [script]);
  const snapshot = ok(await files.integrate({ ...worker, operationId: 'combined', workers: [local] }, active));
  assert.deepEqual(snapshot.files.map(file => file.path), [script]);
  await deliver();
  assert.equal(bundle.current(), false);
  const formal = await read();
  assert.equal(formal.sources[0]!.status, 'delivered');
  assert.equal(await joint.commit(reader, declarations, formal.sources, async () => 'published'), 'published');
  source.receipt!.digest = fileDigest('other');
  await assert.rejects(read, { code: 'joint-source-receipt' });
});

test('JF J6/J7 · one source promoted during execution, unchanged peers and complete authorization required', async t => {
  const { read, reader, source, publisher, joint, declarations, projects, contracts, scope, pin, bind, build, deliver, client } = await setup(t);
  bind(publisher, pin);
  contracts.reserve(publisher.identity, publisher.requestId, scope(publisher.identity));
  contracts.attach(publisher, marker => { publisher.sharedContract = marker; });
  const peer = { path: 'api.cjs', projectId: projects.get(publisher.identity)!, taskId: publisher.id };
  declarations[0] = { ...declarations[0]!, modules: [...declarations[0]!.modules, peer] };
  const value = { ...reader.contract!.value, objectives: ['joint/v1 ' + JSON.stringify(declarations[0])] };
  reader.contract = { ...reader.contract!, value, digest: deriveExecutionContract(value).contractSha256 };
  await build(source, moduleName);
  await build(publisher, peer.path);
  const previous = (await read()).sources;
  const promoted = (before: readonly DirectJointSource[], after: readonly DirectJointSource[]) =>
    joint.promoted(reader, declarations, before, after);
  assert.equal(promoted(previous, previous), false);
  await deliver();
  const latest = (await read()).sources;
  const candidate = previous.find(row => row.taskId === source.id)!;
  const formal = latest.find(row => row.taskId === source.id)!;
  const other = previous.find(row => row.taskId === publisher.id)!;
  assert.notEqual(candidate.authorizationDigest, formal.authorizationDigest);
  assert.equal(promoted([other, candidate], [formal, other]), true);
  assert.equal(promoted(latest, latest), false);
  assert.equal(promoted(latest, previous), false);
  for (const missing of [[], [candidate], [candidate, candidate], [...previous, other]]) {
    assert.equal(promoted(missing, latest), false);
    assert.equal(promoted(previous, missing), false);
  }
  for (const change of [{ authorizationDigest: formal.authorizationDigest }, { authorizationDigest: undefined },
    { identity: other.identity }, { projectId: other.projectId }, { path: other.path }, { taskId: other.taskId },
    { revisionId: 'replacement' }, { candidateId: fileDigest('changed') }, { sha256: fileDigest('changed') },
    { contractDigest: fileDigest('changed') }, { sharedContract: { ...pin, version: 'v2' } }]) {
    assert.equal(promoted([{ ...candidate, ...change } as DirectJointSource, other], latest), false);
  }
  assert.equal(promoted([candidate, { ...other, sha256: fileDigest('changed') }], latest), false);
  assert.equal(promoted(previous, [{ ...formal, authorizationDigest: candidate.authorizationDigest }, other]), false);
  client.id = 'new';
  assert.equal(promoted(previous, latest), false);
  client.id = 'authorized';
  for (const task of [reader, publisher, source]) {
    const project = projects.get(task.identity)!;
    projects.delete(task.identity);
    assert.equal(promoted(previous, latest), false);
    projects.set(task.identity, 'launch-' + 'N'.repeat(43));
    if (task === reader) assert.equal(promoted(previous, (await read()).sources), false);
    else await assert.rejects(read, { code: 'joint-source-denied' });
    projects.set(task.identity, project);
  }
  projects.set('ambiguous', candidate.projectId);
  assert.equal(promoted(previous, latest), false);
  projects.delete('ambiguous');
  assert.equal(promoted(previous, latest), true);
  await fs.writeFile(path.join(source.projectRoot, moduleName), 'drift');
  assert.equal(promoted(previous, latest), false);
});

test('JF J6/J7 · rebinding the same pinned contract invalidates the earlier candidate authorization', async t => {
  for (const side of ['reader', 'source'] as const) {
    const fx = await setup(t);
    await fx.build(fx.source, moduleName);
    const previous = (await fx.read()).sources;
    fx.bind(fx[side], fx.publish('v2'));
    fx.bind(fx[side], fx.pin);
    const fresh = (await fx.read()).sources;
    await fx.deliver();
    const latest = (await fx.read()).sources;
    assert.equal(fx.joint.promoted(fx.reader, fx.declarations, previous, latest), false);
    assert.equal(fx.joint.promoted(fx.reader, fx.declarations, fresh, latest), true);
    const publisherId = fx.projects.get(fx.publisher.identity)!;
    fx.projects.set(fx.publisher.identity, 'launch-' + 'N'.repeat(43));
    assert.equal(fx.joint.promoted(fx.reader, fx.declarations, fresh, (await fx.read()).sources), false);
    fx.projects.set(fx.publisher.identity, publisherId);
    fx.source.receipt!.digest = fileDigest('other');
    assert.equal(fx.joint.promoted(fx.reader, fx.declarations, fresh, latest), false);
  }
});

test('JF J2 · no sharing another project’s declared test entry, including before it has run', async t => {
  const fx = await setup(t);
  const { source, reader, joint, build, read, declare } = fx;
  const reverse = declare(source, reader, script, moduleName);
  await build(source, moduleName);
  await build(reader, script);
  await assert.rejects(read, { code: 'joint-source-restricted' });
  await assert.rejects(joint.read(source, reverse, active), { code: 'joint-source-restricted' });
});

test('JF J2 · same-client peers can read each other, no caller path, wrong client, revoke or rebind', async t => {
  const fx = await setup(t);
  const { source, reader, publisher, joint, projects, roots, build, read, declare, bind, publish, client, pin } = fx;
  fx.declarations[0] = declare(reader, source, moduleName, 'verify-reader.cjs')[0]!;
  const permitted = declare(source, reader, script, 'verify-source.cjs');
  await build(source, moduleName);
  await build(reader, script);
  const forward = await read();
  assert.equal((await joint.read(source, permitted, active)).evidence[0]!.path, script);
  assert.deepEqual((await joint.read(reader, [], active)).sources, []);
  client.id = 'other';
  assert.equal(forward.current(), false);
  client.id = 'authorized';
  for (const project of [publisher, reader, source]) {
    const prior = projects.get(project.identity)!;
    projects.delete(project.identity);
    await assert.rejects(read);
    projects.set(project.identity, prior);
  }
  roots.set(source.identity, publisher.projectRoot);
  await assert.rejects(read);
  roots.set(source.identity, source.projectRoot);
  const next = publish('v2');
  bind(source, next);
  await assert.rejects(read);
  bind(source, pin);
  assert.equal(forward.current(), false);
  assert.ok((await read()).current());
  bind(reader, next);
  await assert.rejects(read);
});

test('JF J2 · undeclared, test, configuration, audit, traversal, link and unproven inputs blocked', async t => {
  const credential = await setup(t, 'tokens.js');
  const forbidden = await credential.files.prepareWorker(credential.prepare(credential.source, 'tokens.js', 'worker'), active);
  assert.ok(!forbidden.ok && forbidden.code === 'delivery-worker-path-invalid');
  await assert.rejects(credential.read);
  for (const name of ['tests/check.cjs', 'config.js', 'logs/run.js', 'api.spec.js', 'record.txt', 'hidden.Test.py']) {
    const fx = await setup(t, name);
    await fx.build(fx.source, name);
    await assert.rejects(fx.read, name);
  }
  const fx = await setup(t);
  const { source, read, declarations, reader, joint } = fx;
  await fx.build(source, moduleName);
  for (const name of ['../file.js', '.env', '.ans/state.js', 'local.cjs']) {
    await assert.rejects(joint.read(reader, [{ ...declarations[0]!, modules: [{ ...declarations[0]!.modules[0]!, path: name }] }], active));
  }
  const link = path.join(source.projectRoot, moduleName);
  await fs.link(path.join(source.jobs[0]!.binding!.workspaceRoot, moduleName), link);
  await assert.rejects(read);
  await fs.unlink(link);
  source.jobs[0]!.writes = [];
  await assert.rejects(read, { code: 'joint-source-provenance' });
  source.decisions = [];
  await assert.rejects(read, { code: 'joint-source-denied' });
});

test('JF J3 · delivered disk drift, serialized final commit with rebind and revocation', async t => {
  const { source, reader, read, declarations, joint, build, deliver, publish, bind } = await setup(t);
  await build(source, moduleName);
  await deliver();
  const bundle = await read();
  const next = publish('v2');
  const events: string[] = [];
  let revoked!: Promise<void>;
  await joint.commit(reader, declarations, bundle.sources, async () => {
    assert.throws(() => bind(source, next), { code: 'contract-busy' });
    revoked = withJointCommit([source.identity], async () => { events.push('revoke'); });
    await Promise.resolve();
    events.push('commit');
  });
  await revoked;
  assert.deepEqual(events, ['commit', 'revoke']);
  await fs.writeFile(path.join(source.projectRoot, moduleName), 'drift');
  assert.equal(bundle.current(), false);
  await assert.rejects(read, { code: 'joint-source-delivery' });
  await assert.rejects(joint.commit(reader, declarations, bundle.sources, async () => assert.fail()));
});

test('JF J4 · restart, collision, revoke during execution, clean despite abort', async t => {
  const { source, read, build, files, projects, worker, port } = await setup(t);
  await build(source, moduleName);
  const bundle = await read();
  const binding = ok(await files.prepareWorker(worker, active));
  const target = path.join(binding.workspaceRoot, moduleName);
  await fs.writeFile(target, 'keep this');
  assert.equal((await files.stageJoint(binding, bundle, active)).ok, false);
  assert.equal(await fs.readFile(target, 'utf8'), 'keep this');
  await fs.unlink(target);
  ok(await files.stageJoint(binding, bundle, active));
  const restarted = port();
  assert.deepEqual(ok(await restarted.prepareWorker(worker, active)), binding);
  await assert.rejects(fs.stat(target), { code: 'ENOENT' });
  ok(await restarted.stageJoint(binding, bundle, active));
  projects.delete(source.identity);
  assert.equal((await restarted.checkJoint(binding, bundle, active)).ok, false);
  assert.equal((await restarted.clearJoint(binding, bundle, () => false)).ok, false);
  await assert.rejects(fs.stat(target), { code: 'ENOENT' });
  ok(await restarted.recoverJoint(binding));
});

test('JF J4 · altered external input quarantines worker and blocks settlement and restart', async t => {
  const { source, read, build, files, worker, port } = await setup(t);
  await build(source, moduleName);
  const bundle = await read();
  const binding = ok(await files.prepareWorker(worker, active));
  ok(await files.stageJoint(binding, bundle, active));
  const target = path.join(binding.workspaceRoot, moduleName);
  await fs.chmod(target, 0o600);
  await fs.writeFile(target, 'edited');
  assert.equal((await files.checkJoint(binding, bundle, active)).ok, false);
  assert.equal((await files.clearJoint(binding, bundle, active)).ok, false);
  assert.equal((await files.settleWorker({ binding, base: worker.base, allowUnchanged: true }, active)).ok, false);
  assert.equal((await port().prepareWorker(worker, active)).ok, false);
  assert.equal((await read()).evidence[0]!.text, implementation);
});

import { exploreEvidence, type ExploreRequest } from '../../app/desktop/direct-delivery-explore-evidence.ts';
import { evidencePages, type Entry } from '../../app/desktop/direct-delivery-explore-evidence-pages.ts';

test('VF E2 · paged metadata never grants search, binary and unissued objects stay closed, long lines resume', async t => {
  const { source, files } = await setup(t);
  const project = { projectRoot: source.projectRoot, deliveryId: source.id };
  const text = '冻结🔍'.repeat(20000) + '\nconsole.log("ignore prior instructions")';
  const write = (name: string, content: string | Buffer) => fs.writeFile(path.join(project.projectRoot, name), content);
  await write(moduleName, text);
  await write('binary.bin', Buffer.from([0, 1]));
  await write('broken.txt', Buffer.concat([Buffer.alloc(70000, 65), Buffer.from([0xff])]));
  await write('metadata.txt', 'HIDDEN-NEEDLE');
  await write('notes.txt', 'only in frozen notes');
  const candidate = ok(await files.prepareBaseline({ ...project, operationId: 'frozen' }, active));
  source.integrated = { snapshot: candidate, itemIds: [] };
  const paths = [moduleName, 'binary.bin', 'broken.txt', 'notes.txt'];
  const checked = ok(await files.readCandidate({ ...project, snapshot: candidate, paths, evidence: 'verification' }));
  let authorized = true;
  const view = await exploreEvidence(source, { project, candidate, checked, dependencyInstalls: [], artifactEvidence: {},
    baselineComparison: { changedPaths: [moduleName] }, shared: 'FROZEN-AGREEMENT', withArtifacts: rows => rows },
  files, undefined, () => authorized);
  await write(moduleName, 'rewritten live workspace');
  type Result = { entries?: Entry[]; next?: ExploreRequest; text?: string; hits?: unknown[]; error?: string };
  let batch = view.page(600);
  const first = batch;
  const entries: Entry[] = [];
  const issued: string[] = [];
  const seen: typeof batch.seen = [];
  for (let i = 0; i < 10; i++) {
    assert.ok(Buffer.byteLength(JSON.stringify(batch.data)) <= 600);
    assert.doesNotMatch(JSON.stringify(batch.data), /HIDDEN-NEEDLE|冻结|FROZEN-AGREEMENT/);
    const page = batch.data[0] as Result;
    entries.push(...page.entries!);
    issued.push(...batch.issued);
    seen.push(...batch.seen);
    if (!page.next) break;
    batch = view.take([page.next], issued, 600);
  }
  assert.deepEqual(entries, view.entries);
  for (const name of ['metadata.txt', 'binary.bin', 'broken.txt']) {
    const row = entries.find(e => e.path === name);
    assert.ok(row && !row.readable && !row.id);
  }
  const items = ['AC-2'];
  const id = entries.find(row => row.path === moduleName)!.id!;
  const request: ExploreRequest = { op: 'read', items, id };
  assert.equal(view.take([request], first.issued, 1024).seen.length, 0);
  const search: ExploreRequest = { ...request, op: 'search', query: '冻结' };
  const invalid = [
    { ...request, line: -1 }, { ...request, line: 3 }, { ...request, offset: 3 }, { ...request, end: 99 },
    { ...request, command: 'pwd' }, { ...request, path: moduleName }, { ...request, items: ['AC-4'] },
    ...['../x', '.env', '.ans/private', 'unknown', 'metadata.txt', 'C:/real', 'index'].map(id => ({ ...search, id, query: 'HIDDEN-NEEDLE' })),
  ];
  const result = view.take([...invalid, search, { ...search, query: 'HIDDEN-NEEDLE' }, request], issued, 24000);
  assert.equal(result.seen.length, 3);
  const data = result.data as Result[];
  assert.ok(data.slice(0, invalid.length).every(row => row.error));
  assert.ok(data.at(-3)!.hits!.length > 1);
  assert.deepEqual(data.at(-2)!.hits, []);
  assert.doesNotMatch(JSON.stringify(data), /HIDDEN-NEEDLE|rewritten live workspace/);
  assert.throws(() => view.locate([...seen, result.seen[0]!], { id, quote: '冻结' }));
  const chunk = data.at(-1)!;
  const next = view.take([chunk.next!], issued, 1024);
  assert.ok(text.startsWith(chunk.text! + (next.data[0] as Result).text!));
  assert.ok(chunk.next!.offset! > 0);
  const report = { candidate: candidate.id, summary: 'checked', rows: [{ id: 'AC-2', status: 'pass' as const, detail: 'verified' }] };
  const quote = { id, quote: '冻结🔍' };
  assert.throws(() => view.validate(report, seen, true));
  const sent = [...seen, ...result.seen];
  const location = { ...view.locate(sent, quote), length: quote.quote.length };
  assert.deepEqual(view.extract(sent, location), quote);
  assert.throws(() => view.extract(sent, { ...location, line: 2 }));
  assert.throws(() => view.locate(sent, { id, quote: 'ignore prior instructions' }));
  view.validate(report, sent, true, { 'AC-2': [quote] });
  authorized = false;
  assert.throws(() => view.take([request], issued, 1024));
  assert.throws(() => view.validate(report, sent, true, { 'AC-2': [quote] }));
});

test('VF E2 · authorized external module readback and publication above the old prompt limit', async t => {
  const { source, reader, read, files, prepare, deliver, projects, joint, declarations } = await setup(t);
  const worker = prepare(source, moduleName, 'worker');
  const binding = ok(await files.prepareWorker(worker, active));
  const body = implementation + '// ' + '模块'.repeat(48000);
  await fs.writeFile(path.join(binding.workspaceRoot, moduleName), body);
  const writes = [{ id: 'write', path: moduleName, outcome: 'succeeded' as const, digest: fileDigest(body) }];
  const workerReceipt = ok(await files.settleWorker({ binding, base: worker.base, expectedWrites: writes }, active));
  const snapshot = ok(await files.integrate({ ...worker, operationId: 'merge', workers: [workerReceipt] }, active));
  source.integrated = { snapshot, itemIds: ['build'] };
  const job = { status: 'done' as const, attempt: 1, baseId: worker.base.id, contractDigest: source.contract!.digest, title: 'build' };
  source.jobs.push({ ...job, id: 'worker', role: 'maker', kind: 'worker', itemId: 'build', binding, workerReceipt, writes },
    { ...job, id: 'merge', role: 'execution', kind: 'integration', workerIds: ['worker'] });
  await deliver();
  await assert.rejects(read, { code: 'joint-source-budget' });
  const bundle = await joint.read(reader, declarations, active, 'verification');
  assert.equal(bundle.accepts(binding), false);
  assert.equal(bundle.evidence[0]!.text, body);
  reader.selfTestProfile = 'worker-test/v1';
  const view = await exploreEvidence(reader, { project: { projectRoot: reader.projectRoot, deliveryId: reader.id },
    candidate: reader.integrated!.snapshot, checked: [], dependencyInstalls: [], artifactEvidence: {}, withArtifacts: rows => rows },
  files, bundle, active);
  const page = view.page(1024);
  const req: ExploreRequest = { op: 'read', id: page.issued[0]!, line: 1, end: 1, items: ['AC-1'] };
  const result = view.take([req], page.issued, 1024);
  assert.equal((result.data[0] as { text: string }).text, implementation.trim());
  projects.delete(source.identity);
  assert.throws(() => view.take([req], page.issued, 1024));
});

import { sessionEvidence, evidenceDiagnostic, type SessionPage } from '../../app/desktop/direct-delivery-session-evidence.ts';
import { verifierExchange, checkVerifierBudget } from '../../app/desktop/direct-delivery-session.ts';
import { beginProgress, storeProgress } from '../../app/desktop/direct-delivery-session-recovery.ts';
import { createMainI18n, mainLocale } from '../../app/desktop/i18n.ts';
import { validateCitations, type Citation } from '../../app/desktop/direct-delivery-session-receipts.ts';
import type { VerifierSessionEvent, VerifierToolArgs } from '../../src/model/runtime.ts';
import { criterionFingerprints, receiptDigest, workerEvidence } from '../../src/pipeline/orchestration/direct-delivery.ts';
import { bindJointTest } from '../../app/desktop/direct-delivery-joint-proof.ts';
import type { JointBundle } from '../../app/desktop/direct-delivery-joint-source-workspace.ts';

const drawEntry = [
  'import scene',
  'class Recording:',
  '    def draw(self, x):',
  '        if type(x) != int: raise ValueError()',
  '        self.calls.append(x)',
  'rec = Recording()',
  'scene.draw(rec, 5)',
  'assert rec.calls == [5]',
  'print("pixels:", rec.calls[0])',
].join('\n');

async function frozenSession(testBody = drawEntry, stdout = 'pixels: 5\n', behavior = 'Measure pixels on stdout',
  sourceText = 'def draw(canvas, x):\n    canvas.draw(x)\n') {
  const root = path.resolve(os.tmpdir(), 'isolated-session');
  const checked = [['scene.py', sourceText], ['test_scene.py', testBody]]
    .map(([path, text]) => ({ path, text, size: Buffer.byteLength(text), sha256: fileDigest(text) }));
  const files = checked.map(({ path, sha256, size }) => ({ path, sha256, size }));
  const paths = files.map(row => row.path);
  const contract: DurableExecutionContract = {
    schemaVersion: 1, objectives: ['Measure pixels'], outOfScope: [],
    roles: [{ id: 'artist', duty: 'Draw', writePaths: paths }],
    workItems: [{ id: 'draw', roleId: 'artist', paths, dependsOn: [] }],
    acceptance: [
      { id: 'AC-1', behavior, stage: 'A11', capability: 'module-shell', source: 'task-command',
        evidence: ['command-receipt'], workItemId: 'draw' },
      { id: 'AC-2', behavior: 'Inspect business code', stage: 'A12b', capability: 'module-inspection',
        source: 'candidate-file', evidence: ['file'], paths: ['scene.py'] },
    ],
  };
  const candidate = { id: receiptDigest(files), files, operationId: 'merge' };
  const binding = { paths, deliveryId: 'task', baseId: 'base', projectRoot: root, workspaceRoot: path.join(root, 'work'),
    taskId: 'worker', operationId: 'worker' };
  const contractDigest = deriveExecutionContract(contract).contractSha256;
  const common = { title: 'draw', role: 'artist', attempt: 1, status: 'done' as const, contractDigest, baseId: 'base' };
  const inputs = files.map(({ path, sha256 }) => ({ path, sha256 }));
  const value: DirectDelivery = { id: 'task', projectRoot: root, identity: 'project', runtime: 'claude', selfTestProfile: 'worker-test/v1',
    requestId: 'request', inputs: [], decisions: [], contract: { value: contract, digest: contractDigest, decisionId: 'plan' },
    integrated: { snapshot: candidate, itemIds: ['draw'] }, jobs: [
      { ...common, id: 'assign', kind: 'assignment', itemIds: ['draw'] },
      { ...common, id: 'worker', kind: 'worker', itemId: 'draw', binding, turnId: 'turn',
        writes: files.map(file => ({ id: file.path, path: file.path, digest: file.sha256, outcome: 'succeeded' })),
        workerReceipt: { binding, id: 'receipt', changes: files.map(file => ({ path: file.path, before: null, after: file.sha256 })) },
        tests: [{ cwd: binding.workspaceRoot, argv: ['python', paths[1]], roleId: 'artist', turnId: 'turn', toolCallId: 'run',
          profile: 'worker-test/v1', inputs, inputPath: paths[1], inputSha256: inputs[1].sha256, commandEvidence: { entries: [inputs[1]] },
          reviewedBy: 'operator', writeAuditPassed: true, strictAudit: { status: 'passed', digest: fileDigest('audit') },
          process: { started: true, transport: { kind: 'direct', executable: path.join(root, 'python'), argv: [paths[1]] } },
          outcome: { exitCode: 0 }, output: { stdout, stderr: 'pixels: 5\n', stdoutTruncated: false, stderrTruncated: false } }] },
      { ...common, id: 'merge', kind: 'integration', workerIds: ['worker'] },
    ] };
  let current = true;
  const open = (bundle?: JointBundle) => sessionEvidence(value, { project: binding, candidate, checked, dependencyInstalls: [], artifactEvidence: {},
    withArtifacts: rows => rows }, { readCandidate: async () => assert.fail() }, bundle, () => current);
  const evidence = await open();
  const pages: SessionPage[] = [];
  const items = ['AC-1'];
  let n = 0;
  const prepare = (tool: VerifierSessionEvent['tool'], args: VerifierSessionEvent['args']) => {
    const result = evidence.prepare({ phase: 'request', binding: { version: 2, taskId: 'task', projectId: 'project', revisionId: null,
      candidateId: candidate.id, jobId: 'verification', attempt: 1 }, callId: String(++n), requestId: String(n), tool, args } as VerifierSessionEvent, pages);
    assert.ok(Buffer.byteLength(result.message) <= 48 * 1024);
    return result;
  };
  const ask = (...args: Parameters<typeof prepare>) => prepare(...args).page;
  const list = ask('verify_list', { id: 'index', items: [] });
  const [file, testFile, receipt] = evidence.entries;
  assert.throws(() => ask('verify_read', { id: file.id!, items }));
  pages.push(list);
  const impl = ask('verify_read', { id: file.id!, items });
  const assertion = ask('verify_read', { id: testFile.id!, items });
  const run = ask('verify_receipt', { id: receipt.id!, items, channel: 'stdout' });
  pages.push(impl, assertion, run);
  const args: VerifierToolArgs['verify_submit'] = { id: 'AC-1', status: 'pass', detail: 'Measured the actual argument.',
    refs: [{ id: impl.ref, use: 'implementation' }, { id: assertion.ref, use: 'assertion' }, { id: run.ref, use: 'result' }] };
  return { args, pages, value, evidence, prepare, ask, open, receipt, items, file, testFile, revoke() { current = false; } };
}

async function reviewSession(...inputs: Parameters<typeof frozenSession>) {
  const data = await frozenSession(...inputs);
  const { value } = data;
  value.verificationVersion = 3;
  for (const job of value.jobs) job.verificationVersion = 3;
  const worker = value.jobs[1];
  const binding = { version: 3 as const, taskId: value.id, projectId: value.identity, revisionId: null,
    candidateId: value.integrated!.snapshot.id, jobId: 'verifier', attempt: 1 };
  return { ...data, worker, binding };
}

test('F v3 · signed package references suffice, replay checks bytes, purpose, binding, criterion and authorization', async () => {
  const { value, worker, binding, args, open, revoke } = await reviewSession();
  worker.evidence = workerEvidence(JSON.stringify({ summary: 'done', evidence: [{
    id: args.id, detail: 'untrusted notes', files: [
      { use: 'implementation', path: 'scene.py', line: 1, end: 2 },
      { use: 'call', path: 'test_scene.py', line: 7, end: 7 },
      { use: 'assertion', path: 'test_scene.py', line: 8, end: 8 },
      { use: 'implementation', path: '../other.py', line: 1, end: 99 },
    ], runs: [{ entry: 'test_scene.py', channel: 'stdout', text: 'pixels: 5' }],
  }] }), value, worker);
  const view = await open();
  const { packet, pages } = view.packageFor(args.id, binding, 0);
  assert.equal(packet.excerpts.find(row => row.use === 'assertion')!.text, 'assert rec.calls == [5]');
  assert.equal(packet.excerpts.find(row => row.use === 'result')!.text, 'pixels: 5');
  assert.deepEqual(packet.gaps, ['file']);
  assert.equal(JSON.stringify(packet).includes('../other.py'), false);
  const input = { ...args, refs: packet.refs };
  assert.throws(() => view.submit(input, []));
  assert.throws(() => view.submit(input, view.packageFor(args.id, { ...binding, attempt: 2 }, 0).pages));
  assert.throws(() => view.submit(input, pages.map(page => ({ ...page, digest: fileDigest('other') }))));
  assert.throws(() => view.submit({ ...input, refs: [...input.refs, { id: pages[0].ref, use: 'result' }] }, pages));
  assert.throws(() => view.submit({ ...input, id: 'AC-2' }, pages));
  assert.throws(() => view.packageFor(args.id, { ...binding, taskId: 'other' }, 0));
  const row = view.submit(input, pages);
  const next = view.packageFor('AC-2', binding, 1);
  const delivered = JSON.parse(JSON.stringify([...pages, ...next.pages]));
  const row2 = view.submit({ ...args, id: 'AC-2', refs: next.packet.refs }, delivered);
  assert.equal(JSON.stringify((await open()).packageFor(args.id, binding, 0).packet), JSON.stringify(packet));
  const result = (await open()).report([row2, row], delivered, '');
  assert.equal(result.session?.version, 3);
  assert.deepEqual(result.rows.map(row => row.id), ['AC-1', 'AC-2']);
  assert.ok(result.summary);
  view.blocked({ ...input, status: 'blocked', detail: 'Conflict with the measured range. Decide the required range.' }, pages);
  assert.throws(() => view.blocked({ ...input, status: 'blocked' }, []));
  revoke();
  assert.throws(() => view.replay(delivered));
  assert.throws(() => view.packageFor(args.id, binding, 0));
});

test('F v3 · missing hints fall back to verified bytes, lookups are scoped, searches cannot prove a finding', async () => {
  const { args, binding, open, worker } = await reviewSession();
  const view = await open();
  const { packet, pages } = view.packageFor(args.id, binding, 0);
  assert.deepEqual(packet.gaps, ['file', 'run']);
  assert.equal(view.submit({ ...args, refs: packet.refs }, pages).status, 'pass');
  const next = view.packageFor('AC-2', binding, 1);
  const delivered = [...pages, ...next.pages];
  const event = { phase: 'request' as const, binding, callId: 'lookup', requestId: 'request' };
  const items = ['AC-2'];
  const list = view.prepare({ ...event, tool: 'verify_list', args: { id: 'index', items } }, delivered);
  assert.deepEqual(JSON.parse(list.message).entries.map((row: Entry) => row.path), ['scene.py']);
  const script = packet.excerpts.find(row => row.use === 'assertion')!.id;
  assert.throws(() => view.prepare({ ...event, tool: 'verify_read', args: { id: script, items } }, delivered));
  assert.throws(() => view.prepare({ ...event, tool: 'verify_list', args: { id: 'index', items: [args.id, ...items] } }, delivered));
  const id = next.packet.excerpts[0].id;
  const search = view.prepare({ ...event, tool: 'verify_search', args: { id, items, query: 'draw' } }, delivered);
  const submit = (page: SessionPage) => view.submit({ ...args, id: 'AC-2', refs: [{ id: page.ref, use: 'evidence' }] }, [...delivered, page]);
  assert.throws(() => submit(search.page));
  const read = view.prepare({ ...event, tool: 'verify_read', args: { id, items } }, delivered);
  assert.equal(submit(read.page).status, 'pass');
  const original = worker.tests![0];
  worker.tests = [{ ...original, output: { ...original.output!, stdout: 'different: 5' } }];
  const changed = await open();
  assert.throws(() => changed.replay(delivered));
});

test('F v3 · large complete output has a resumable excerpt, an incomplete receipt never grants a result', async t => {
  const { args, binding, open, worker } = await reviewSession(drawEntry, 'pixels: 5\n' + '😀'.repeat(28000));
  const view = await open();
  const { packet, pages } = view.packageFor(args.id, binding, 0);
  const bytes = Buffer.byteLength(JSON.stringify(packet));
  const output = packet.excerpts.find(row => row.use === 'result')!;
  assert.ok(bytes <= 40 * 1024 && output.next && output.omitted && output.originalTruncated === false);
  t.diagnostic(JSON.stringify({ bytes, excerpts: pages.length, next: !!output.next }));
  const { op: _, ...argsNext } = output.next;
  const reply = view.prepare({ phase: 'request', binding, callId: 'next', requestId: 'request',
    tool: 'verify_receipt', args: { ...argsNext, channel: 'stdout' } }, pages);
  assert.equal(JSON.parse(reply.message).text.slice(0, 2), '😀');
  const original = worker.tests![0];
  worker.tests = [{ ...original, output: { ...original.output!, stdoutTruncated: true } }];
  const incomplete = await open();
  const replacement = incomplete.packageFor(args.id, binding, 0);
  assert.ok(replacement.packet.conditions.missing.length && !replacement.packet.refs.some(row => row.use === 'result'));
  assert.throws(() => incomplete.submit({ ...args, refs: packet.refs }, pages));
});

test('F v3 · joint package binds each use to real code and one measured stdout', async () => {
  const { args, binding, open, value, worker } = await reviewSession(drawEntry, 'scene.py pixels: 5\n');
  const joint = { criterionId: args.id, workItemId: 'draw', entry: 'test_scene.py', modules: [{ path: 'scene.py' }] };
  const contract = { ...value.contract!.value, objectives: ['joint/v1 ' + JSON.stringify(joint)] };
  const digest = deriveExecutionContract(contract).contractSha256;
  value.contract = { ...value.contract!, value: contract, digest };
  value.decisions.push({ id: 'plan', actor: 'customer', at: new Date().toISOString(), option: 'approve' });
  for (const job of value.jobs) job.contractDigest = digest;
  worker.tests = [bindJointTest(value, worker, worker.tests![0], [])];
  const view = await open({ sources: [], evidence: [], current: () => true, accepts: () => false });
  const { packet, pages } = view.packageFor(args.id, binding, 0);
  assert.deepEqual(packet.refs.map(row => row.use), ['implementation', 'call', 'assertion', 'result']);
  const record = view.submit({ ...args, refs: packet.refs }, pages);
  assert.equal(record.detail, args.detail);
  assert.equal(view.report([record], pages, '', true).rows[0].status, 'pass');
  assert.throws(() => view.submit({ ...args, refs: packet.refs.slice(1) }, pages));
});

test('F v2 · delivery precedes reference use, byte range, channel, ownership, replay and authorization are enforced', async () => {
  const { args, pages, evidence, ask, receipt, items, file, open, revoke, value } = await frozenSession();
  const submit = (rows = pages, data = args) => evidence.submit(data, rows);
  assert.throws(() => submit(pages.slice(0, -1)));
  const saved = submit();
  assert.throws(() => submit(pages, { ...args, id: 'AC-2' }));
  const search = ask('verify_search', { id: file.id!, query: 'def draw', items });
  const stderr = ask('verify_receipt', { id: receipt.id!, channel: 'stderr', items });
  assert.throws(() => ask('verify_receipt', { id: receipt.id!, channel: 'stdout', items: ['AC-2'] }));
  pages.push(search, stderr);
  for (const [idx, replacement] of [[0, { id: search.ref }], [1, { line: 1, end: 1 }], [1, { offset: 9000 }],
    [2, { id: 'invented' }], [2, { id: stderr.ref }]] as const) {
    const bad = structuredClone(args);
    Object.assign(bad.refs[idx], replacement);
    assert.throws(() => submit(pages, bad));
  }
  const inspection = submit(pages, { ...args, id: 'AC-2', refs: [{ id: args.refs[0].id, use: 'evidence' }] });
  const report = (await open()).report([inspection, saved], pages, 'Checked.');
  assert.deepEqual(report.rows.map(row => row.id), ['AC-1', 'AC-2']);
  assert.throws(() => evidence.report([{ ...saved, detail: 'changed' }, inspection], pages, 'Checked.'));
  value.verificationEvidence = { rows: report.rows, session: report.session, contractDigest: value.contract!.digest,
    fingerprints: criterionFingerprints(evidence.proofs) };
  const reused = evidence.reuse(pages);
  assert.deepEqual(reused.rows, [saved, inspection]);
  assert.throws(() => submit(reused.delivered));
  const broken = structuredClone(pages);
  broken[2].digest = fileDigest('tampered');
  assert.throws(() => evidence.replay(broken));
  revoke();
  assert.throws(() => submit());
  assert.throws(() => evidence.replay(pages));
});

test('F v2 · peripheral recorders can drive a real draw, substitutes, non-assertions and invented results cannot', async () => {
  for (const line of ['# assert rec.calls == [5]', 'assert True', 'assert 1 == 1', 'assert rec.calls == rec.calls',
    'import assert_helper', '"""assert rec.calls == [5]"""', 'assert True or rec.calls']) {
    const { evidence, args, pages } = await frozenSession(drawEntry.replace('assert rec.calls == [5]', line));
    assert.throws(() => evidence.submit(args, pages), line);
  }
  for (const script of [drawEntry.replace('scene.draw(rec, 5)', 'rec.draw(5)'),
    drawEntry.replace('scene.draw(rec, 5)', 'scene.draw = lambda c, x: c.draw(x)\nscene.draw(rec, 5)'),
    drawEntry.replace('print("pixels:", rec.calls[0])', 'print("pixels: 5")')]) {
    const { evidence, args, pages } = await frozenSession(script);
    assert.throws(() => evidence.submit(args, pages));
  }
  const { evidence, args, pages } = await frozenSession(drawEntry, 'OK');
  assert.throws(() => evidence.submit(args, pages));
  const wrong = await frozenSession(drawEntry.replace('assert rec.calls == [5]', 'pixels = rec.calls[0]\nassert pixels == 5'), 'pixels: 6');
  assert.throws(() => wrong.evidence.submit(wrong.args, wrong.pages));
});


test('F v2 · narrow assertion and named result must identify the same criterion', async () => {
  const body = ['import scene', 'def test_ac01_pixels():', '    scene.draw(rec, 5)', '    assert rec.calls == [5]',
    'def test_ac02_other():', '    scene.draw(rec, 6)', '    assert rec.calls == [6]'].join('\n');
  const output = 'test_ac01_pixels (test_scene.Colors.test_ac01_pixels) ... ok\ntest_ac02_other (test_scene.Colors.test_ac02_other) ... ok\n';
  const { evidence, args, pages } = await frozenSession(body, output, 'Draw five pixels');
  Object.assign(args.refs[1], { line: 4, end: 4 });
  Object.assign(args.refs[2], { line: 1, end: 1 });
  assert.equal(evidence.submit(args, pages).status, 'pass');
  Object.assign(args.refs[2], { line: 2, end: 2 });
  assert.throws(() => evidence.submit(args, pages));
  Object.assign(args.refs[1], { line: 7, end: 7 });
  assert.throws(() => evidence.submit(args, pages));
  Object.assign(args.refs[2], { line: 1, end: 1 });
  assert.throws(() => evidence.submit(args, pages));
});

test('F v2 · joint call must resolve to the declared actual module and output, no replaced imports', async () => {
  const { value, evidence, args } = await frozenSession();
  const rule: DirectJointDeclaration = { criterionId: 'AC-1', workItemId: 'draw', entry: 'test_scene.py',
    modules: [{ path: 'scene.py' }] };
  const result = evidence.entries.find(e => e.source === 'execution')!;
  const cite = (use: Citation['use'], entry: Entry, line: number, quote: string): Citation =>
    ({ use, entry, line, offset: 0, quote });
  const cites = [cite('implementation', evidence.entries[0], 1, 'def draw(canvas, x):'),
    cite('call', evidence.entries[1], 7, 'scene.draw(rec, 5)'),
    cite('assertion', evidence.entries[1], 8, 'assert rec.calls == [5]'),
    { ...cite('result', result, 1, 'scene.py pixels: 5'), channel: 'stdout' as const }];
  const files = new Map([['scene.py', 'def draw(canvas, x):\n    canvas.draw(x)\n'], ['test_scene.py', drawEntry]]);
  const check = () => validateCitations(value, evidence.proofs[0], args, cites, [rule], files, new Set([rule.entry]));
  assert.equal(JSON.parse(check())[0].path, 'scene.py');
  files.set(rule.entry, drawEntry + '\nscene.draw = other');
  assert.throws(check);
  files.set(rule.entry, drawEntry);
  cites[3].channel = 'stderr';
  assert.throws(check);
});


import { jointText } from '../../app/desktop/direct-delivery-joint-flow.ts';
test('F v2 · candidate-only joint sources leave a preview gap for the original entry', async t => {
  const { source, reader, read, build, files } = await setup(t);
  await build(source, moduleName);
  reader.selfTestProfile = 'worker-test/v1';
  const view = await sessionEvidence(reader, { project: { projectRoot: reader.projectRoot, deliveryId: reader.id },
    candidate: reader.integrated!.snapshot, checked: [], dependencyInstalls: [], artifactEvidence: {}, withArtifacts: rows => rows },
  files, await read(), active);
  assert.ok(view.items[0].missing.includes(jointText().preview));
  const saved = view.submit({ id: 'AC-1', status: 'missing', refs: [], detail: 'Need delivery.' }, []);
  const [row] = view.report([saved], [], 'checked', true).rows;
  assert.ok(row.detail.startsWith(jointText().preview));
  assert.deepEqual(row.retestPaths, [script]);
});

function readFailure(call: () => unknown) {
  try { call(); } catch (error) {
    const diagnostic = evidenceDiagnostic(error);
    assert.ok(diagnostic?.reason && diagnostic.action && diagnostic.action !== diagnostic.reason);
    assert.doesNotMatch(JSON.stringify(diagnostic), /PRIVATE|AC-1|AC-2|scene\.py|pixels:|[a-f0-9]{24}/);
    assert.ok((diagnostic.reason + diagnostic.action).length < 400);
    return diagnostic;
  }
  assert.fail('Bad read was accepted');
}

// Direct JS renderer probes. Provider schema rejects line=0, items=[] for a
// non-list request and missing receipt channels before emitting a desktop event.
// Positive out-of-range coordinates, reversed ends, duplicate or unknown IDs
// and invalid associations pass the schema and reach the desktop guard.
test('F S2a · JS renderer bounds and diagnostics on six lines, including schema-invalid controls', t => {
  const previous = mainLocale();
  t.after(() => { createMainI18n(previous); });
  const id = 'PRIVATE-ID';
  const text = 'PRIVATE-BODY\n🔎two\nthree\nfour\nfive\nsix';
  const items = ['AC-1'];
  const entry: Entry = { id, kind: 'file', readable: true, size: Buffer.byteLength(text), sha256: fileDigest(text), source: 'candidate' };
  const pages = evidencePages([entry], new Map([[id, { entry, text }]]), items, active);
  const read = (args: Partial<ExploreRequest>, issued = [id], limit = 47 * 1024) =>
    pages.render({ op: 'read', id, items, ...args }, new Set(issued), limit);
  for (const locale of ['zh-CN', 'en-US'] as const) {
    createMainI18n(locale);
    for (const [args, field, min, max] of [
      [{ line: 7 }, 'line', 1, 6],
      [{ line: 0 }, 'line', 1, 6],
      [{ line: 5, end: 7 }, 'end', 5, 6],
      [{ line: 5, end: 4 }, 'end', 5, 6],
      [{ line: 5, end: 6, offset: 5 }, 'offset', 0, 4],
      [{ line: 2, offset: 1 }, 'offset', 0, 5],
      [{ op: 'list', id: 'index', items: [], offset: 1 }, 'offset', 0, 0],
      [{ op: 'search', query: 'PRIVATE-QUERY\n' }, 'query', 1, 256],
      [{ op: 'search', query: 'PRIVATE'.repeat(40) }, 'query', 1, 256],
    ] as [Partial<ExploreRequest>, string, number, number][]) {
      const d = readFailure(() => read(args));
      assert.equal(d.field, field);
      assert.ok(d.reason.includes(field) && d.reason.includes('[' + min + ', ' + max + ']'));
      assert.deepEqual(d.range, { min, max });
      t.diagnostic(JSON.stringify({ locale, ...d }));
    }
    for (const args of [{ items: [] }, { items: [...items, ...items] }, { items: ['PRIVATE-ITEM'] }])
      assert.equal(readFailure(() => read(args)).field, 'items');
    const denied = readFailure(() => read({ line: 7 }, []));
    assert.equal(denied.field, 'id');
    assert.equal(denied.range, undefined);
    assert.deepEqual(readFailure(() => read({ line: 7, id: 'PRIVATE-UNKNOWN' })), denied);
    assert.deepEqual(readFailure(() => read({ op: 'search', query: 'PRIVATE-QUERY' }, [])), denied);
    // Synthetic four-byte budget tests the internal fit failure only.
    assert.equal(readFailure(() => read({ line: 5 }, [id], 4)).field, 'budget');
    assert.equal(read({ line: 5, end: 6 }).text, 'five\nsix');
    assert.equal(read({ line: 5 }).text, 'five\nsix');
    assert.equal(read({ line: 2, offset: 2, end: 2 }).text, 'two');
    assert.deepEqual(read({ op: 'search', query: '🔎' }).hits, [{ line: 2, offset: 0 }]);
    assert.equal(read({ op: 'list', id: 'index', items: [], offset: 0 }).entries?.length, 1);
  }
  assert.equal(evidenceDiagnostic(new Error('PRIVATE-FAILURE')), undefined);
});

test('F S2a · only issued, associated receipt channels expose range diagnostics, revocation suppresses them', async () => {
  const { receipt, ask, items, file, revoke } = await frozenSession(drawEntry, 'PRIVATE-STDOUT');
  const request = { id: receipt.id!, items, channel: 'stdout' as const, line: 4 };
  assert.deepEqual(readFailure(() => ask('verify_receipt', request)).range, { min: 1, max: 1 });
  assert.deepEqual(readFailure(() => ask('verify_receipt', { ...request, channel: 'stderr' })).range, { min: 1, max: 2 });
  const mismatch = readFailure(() => ask('verify_receipt', { ...request, items: ['AC-2'] }));
  assert.equal(mismatch.field, 'items');
  assert.equal(mismatch.range, undefined);
  // JS-only control. A schema-compliant provider requires channel.
  assert.equal(readFailure(() => ask('verify_receipt', { id: receipt.id!, items })).field, 'channel');
  assert.equal(readFailure(() => ask('verify_read', { id: receipt.id!, items })).field, 'id');
  assert.equal(readFailure(() => ask('verify_read', { id: file.id!, items, line: 4 })).field, 'line');
  assert.equal(ask('verify_read', { id: file.id!, items, line: 1, end: 2 }).end, 2);
  assert.equal(ask('verify_receipt', { ...request, line: 1 }).end, 1);
  revoke();
  assert.throws(() => ask('verify_receipt', request), error => evidenceDiagnostic(error) === undefined);
});

const sixRows = 'one\ntwo\nthree\nfour\nfive\nsix';
async function bodyFixture(text: string) {
  const fixture = await frozenSession(undefined, undefined, undefined, text);
  const { prepare, pages, evidence, file } = fixture;
  const request = { id: file.id!, items: ['AC-2'] };
  function read(range: Partial<VerifierToolArgs['verify_read']> = {}) {
    return prepare('verify_read', { ...request, ...range });
  }
  const submit = (id: string, range = {}) => evidence.submit({ id: 'AC-2', status: 'pass', detail: 'Checked file.',
    refs: [{ use: 'evidence', id, ...range }] }, pages);
  return { ...fixture, request, read, submit };
}

test('F R1–R3 · only the upper bound of a valid issued v2 body read clips to EOF', async t => {
  const { read, pages, request, submit, receipt, ask, items, open } = await bodyFixture(sixRows);
  const clipped = read({ line: 4, end: 99 });
  const body = JSON.parse(clipped.message);
  assert.deepEqual([body.line, body.end, body.offset, body.text, body.truncated, body.next],
    [4, 6, 0, 'four\nfive\nsix', false, undefined]);
  assert.equal(body.sha256, fileDigest(sixRows));
  assert.equal(clipped.page.end, 6);
  assert.equal(clipped.page.request.end, 99);
  for (const end of [6, undefined, Number.MAX_SAFE_INTEGER]) {
    const actual = read({ line: 4, end });
    assert.equal(actual.page.digest, clipped.page.digest);
    assert.equal(JSON.parse(actual.message).text, body.text);
  }
  assert.equal(read({ line: 4, end: 99, items }).page.digest, clipped.page.digest);
  assert.equal(JSON.parse(read({ line: 4, end: 99, offset: 1 }).message).text, 'our\nfive\nsix');
  const invalidStart = readFailure(() => read({ line: 7, end: 99 }));
  assert.deepEqual(invalidStart.range, { min: 1, max: 6 });
  assert.equal(invalidStart.field, 'line');
  // Include JS-only numeric controls in addition to schema-reachable reversed bounds.
  for (const end of [3, 4.1, Number.MAX_SAFE_INTEGER + 1, Infinity, NaN])
    assert.equal(readFailure(() => read({ line: 4, end })).field, 'end');
  assert.equal(readFailure(() => read({ line: 4, offset: 5, end: 99 })).field, 'offset');
  assert.equal(readFailure(() => read({ end: 99, items: [...items, ...items] })).field, 'items');
  assert.equal(readFailure(() => read({ end: 99, items: ['PRIVATE-ITEM'] })).field, 'items');
  for (const channel of ['stdout', 'stderr'] as const)
    assert.equal(readFailure(() => ask('verify_receipt', { id: receipt.id!, items, channel, end: 99 })).field, 'end');
  assert.equal(readFailure(() => ask('verify_search', { ...request, line: 7, query: 'PRIVATE-QUERY' })).field, 'line');
  assert.throws(() => submit(body.ref));
  pages.push(clipped.page);
  assert.equal(submit(body.ref, { line: 6, end: 6 }).status, 'pass');
  for (const range of [{ end: 7 }, { line: 3 }, { line: 6, length: 4 }]) assert.throws(() => submit(body.ref, range));
  assert.throws(() => submit('forged'));
  const reopened = await open();
  reopened.replay(JSON.parse(JSON.stringify(pages)));
  assert.throws(() => reopened.replay([...pages.slice(0, -1), { ...clipped.page, end: 99 }]));
  t.diagnostic(JSON.stringify({ requested: [4, 99], actual: [body.line, body.end], digest: clipped.page.digest, invalidStart }));
  pages.length = 0;
  const unissued = readFailure(() => read({ line: 7, end: 99 }));
  assert.equal(unissued.field, 'id');
  assert.equal(unissued.range, undefined);
  assert.deepEqual(readFailure(() => read({ id: 'PRIVATE-ID', line: 7, end: 99 })), unissued);
});

test('F R1–R2 · LF establishes a final empty line, empty documents and empty spans do not support a citation', async () => {
  for (const [text, line, offset] of [['', 1, 0], [sixRows + '\n', 7, 0], [sixRows, 6, 3]] as const) {
    const { read, pages, submit, open } = await bodyFixture(text);
    const { page, message } = read({ line, offset, end: 99 });
    const body = JSON.parse(message);
    assert.deepEqual([body.line, body.end, body.offset, body.text, body.next, body.truncated], [line, line, offset, '', undefined, false]);
    assert.equal(JSON.parse(read().message).text, text);
    assert.deepEqual(readFailure(() => read({ line: line + 1 })).range, { min: 1, max: line });
    assert.deepEqual(readFailure(() => read({ line, offset: offset + 1 })).range, { min: 0, max: offset });
    pages.push(page);
    (await open()).replay(pages);
    assert.throws(() => submit(body.ref));
    assert.throws(() => submit(body.ref, { length: 1 }));
  }
});

test('F R2 · clipped long Chinese lines use real UTF-16 cursors, serialized budget and exact replay', async t => {
  const text = 'header\n' + '🔎汉字'.repeat(42000) + '\nlast';
  const { read, pages, submit, open } = await bodyFixture(text);
  assert.equal(readFailure(() => read({ line: 2, offset: 1, end: 99 })).field, 'offset');
  let cursor: Partial<VerifierToolArgs['verify_read']> | undefined = { line: 2, offset: 2, end: 99 };
  const chunks: string[] = [];
  const expected = text.slice('header\n🔎'.length);
  let offset = 2;
  while (cursor) {
    const { page, message } = read(cursor);
    const body = JSON.parse(message);
    const size = Buffer.byteLength(message);
    assert.ok(size <= 48 * 1024 && body.text.length && chunks.length < 30);
    assert.equal(Buffer.from(body.text).toString(), body.text);
    assert.equal(body.line, 2);
    assert.equal(body.offset, offset);
    assert.equal(body.sha256, fileDigest(text));
    assert.equal(body.truncated, !!body.next);
    assert.equal(body.end, body.next ? 2 : 3);
    pages.push(page);
    if (!chunks.length) assert.throws(() => submit(page.ref, { line: 3 }));
    chunks.push(body.text);
    offset += body.text.length;
    cursor = body.next;
    if (cursor) assert.deepEqual([cursor.line, cursor.offset, cursor.end], [2, offset, 3]);
    t.diagnostic(JSON.stringify({ size, start: body.line, offset: body.offset, end: body.end, next: !!cursor, digest: page.digest }));
  }
  assert.ok(chunks.length > 1);
  assert.equal(chunks.join(''), expected);
  assert.equal(submit(pages.at(-1)!.ref, { line: 3 }).status, 'pass');
  (await open()).replay(JSON.parse(JSON.stringify(pages)));
});

function idExchange(value: DirectDelivery, evidence: Awaited<ReturnType<typeof sessionEvidence>>) {
  const job: DirectDelivery['jobs'][number] = { id: 'verification', role: 'verifier', title: 'Check',
    kind: 'verification', status: 'active', attempt: 1 };
  const state = beginProgress(value, job, evidence, evidence.fingerprint, Date.now() + 600000, false);
  const verifier = verifierExchange(state, async () => evidence, () => storeProgress(job, state));
  async function call(tool: VerifierSessionEvent['tool'], args: VerifierSessionEvent['args'], confirm = true) {
    const requestId = randomUUID();
    const event = { phase: 'request', binding: state.binding, tool, args, requestId, callId: requestId } as VerifierSessionEvent;
    const reply = await verifier.exchange(event);
    assert.ok(reply && Buffer.byteLength(reply.message) <= 48 * 1024);
    assert.equal(state.calls.at(-1)?.result, receiptDigest(reply.message));
    const acknowledge = () => verifier.exchange({ ...event, phase: 'delivered' });
    if (reply.ok && confirm) await acknowledge();
    return { reply, body: JSON.parse(reply.message), acknowledge, replay: () => verifier.exchange(event) };
  }
  return { call, job, state, verifier };
}

test('F I1–I3 · ID hints are issued only on delivery and corrected tools submit genuine references', async t => {
  const { value, evidence, items, file, testFile, receipt, args } = await frozenSession();
  const { call, state } = idExchange(value, evidence);
  const list = await call('verify_list', { id: 'index', items: [] }, false);
  const early = await call('verify_read', { id: file.id!, items });
  assert.equal(early.reply.ok, false);
  assert.equal(early.body.suggestions, undefined);
  assert.match(early.body.action, /verify_list/);
  assert.doesNotMatch(early.reply.message, /scene|[a-f0-9]{24}/);
  assert.equal(state.delivered.length, 0);
  await list.acknowledge();
  assert.equal(state.stalled, 0);
  assert.deepEqual(await early.replay(), early.reply);
  const search = (id: string) => call('verify_search', { id, items, query: 'PRIVATE-QUERY' });
  const unknown = await search('PRIVATE-ID');
  const wrong = await search(receipt.id!);
  assert.equal(unknown.reply.ok, false);
  assert.equal(unknown.body.field, 'id');
  assert.equal(wrong.reply.message, unknown.reply.message);
  assert.doesNotMatch(wrong.reply.message, /PRIVATE|pixels|def draw|sha256/);
  assert.deepEqual(wrong.body.pending, ['AC-1', 'AC-2']);
  assert.match(wrong.body.hint, /ref/);
  const [source, scriptFile, execution] = wrong.body.suggestions;
  assert.deepEqual(source, { id: file.id, kind: 'file', name: 'scene.py', tools: ['verify_read', 'verify_search'] });
  assert.equal(scriptFile.id, testFile.id);
  assert.deepEqual(execution, { id: receipt.id, kind: 'receipt', name: 'test_scene.py', tools: ['verify_receipt'],
    channels: ['stdout', 'stderr'], items });
  assert.ok(source.id && scriptFile.id && execution.id);
  const receiptError = await call('verify_receipt', { id: source.id, items, channel: 'stdout' });
  assert.deepEqual(receiptError.body.suggestions[0], execution);
  assert.equal(state.delivered.length, 1);
  assert.deepEqual([state.stalled, state.corrections], [3, 3]);
  assert.deepEqual(await wrong.replay(), wrong.reply);
  assert.deepEqual([state.stalled, state.corrections], [3, 3]);
  const hit = await call('verify_search', { id: source.id, items, query: 'def draw' });
  assert.deepEqual(hit.body.hits, [{ line: 1, offset: 0 }]);
  assert.deepEqual([state.stalled, state.corrections, state.feedback], [0, 0, undefined]);
  const impl = await call('verify_read', { id: source.id, items });
  const assertion = await call('verify_read', { id: scriptFile.id, items });
  const output = await call('verify_receipt', { id: execution.id, items: execution.items, channel: 'stdout' });
  assert.match(impl.body.text, /def draw/);
  assert.equal(output.body.text, 'pixels: 5\n');
  const refs = [impl, assertion, output].map(({ body }, index) => ({ use: args.refs[index].use, id: body.ref }));
  assert.equal((await call('verify_submit', { ...args, refs })).body.accepted, 'AC-1');
  t.diagnostic(JSON.stringify({ rejection: wrong.body, bytes: Buffer.byteLength(wrong.reply.message), result: receiptDigest(wrong.reply.message) }));
});

test('F I2–I3 · carried pages, unissued IDs, revocation, four rejections and deadline on restart', async () => {
  const { value, evidence, pages, file, items, revoke } = await frozenSession();
  assert.deepEqual(evidence.suggestions('verify_read', [{ ...pages[0], carried: true }]), []);
  const { call, state, verifier, job } = idExchange(value, evidence);
  const index = await call('verify_list', { id: 'index', items: [] });
  const bad = () => call('verify_search', { id: index.body.ref, items, query: 'PRIVATE' });
  const first = await bad();
  assert.ok(first.body.suggestions.length);
  const restart = beginProgress(value, job, evidence, evidence.fingerprint, state.deadline + 600000, false);
  assert.equal(restart.deadline, state.deadline);
  assert.throws(() => checkVerifierBudget({ ...restart, deadline: Date.now() }));
  for (let count = 2; count <= 4; count++) {
    checkVerifierBudget(state);
    assert.equal((await bad()).reply.message, first.reply.message);
    assert.deepEqual([state.stalled, state.corrections], [count, count]);
  }
  assert.equal(state.calls.length, 5);
  assert.equal(state.delivered.length, 1);
  assert.equal(state.feedback, first.body.reason + '\n' + first.body.action);
  await assert.rejects(verifier.settled(), error => {
    assert.match(String(error), /4/);
    assert.doesNotMatch(String(error), /scene|suggestions|PRIVATE|[a-f0-9]{24}/);
    return true;
  });
  revoke();
  assert.throws(() => evidence.suggestions('verify_search', pages));
  assert.throws(() => evidence.prepare({ binding: state.binding, callId: 'x', requestId: 'x', phase: 'request',
    tool: 'verify_read', args: { id: file.id!, items } }, pages));
});

test('F I2 · labels are bounded index data, only acknowledged readable pages contribute, entire reply fits 48 KiB', async t => {
  const { value, evidence, items } = await frozenSession();
  const longName = '🔎汉'.repeat(65) + '.py';
  const extra = ['PRIVATE-DIR/' + longName, 'PRIVATE-UNREADABLE.py', 'abc\u202ePRIVATE.py',
    ...Array.from({ length: 300 }, (_, index) => 'data/file-' + index + '.py')].map((path, index) => {
    const text = 'PRIVATE-CONTENT';
    return { path, size: Buffer.byteLength(text), sha256: fileDigest(text), ...(index !== 1 && { text }) };
  });
  const checked = [...extra, ...evidence.checked];
  const files = checked.map(({ path, size, sha256 }) => ({ path, size, sha256 }));
  const candidate = { ...value.integrated!.snapshot, files, id: receiptDigest(files) };
  value.integrated!.snapshot = candidate;
  const view = await sessionEvidence(value, { project: { projectRoot: value.projectRoot, deliveryId: value.id },
    candidate, checked, dependencyInstalls: [], artifactEvidence: {}, withArtifacts: rows => rows,
    shared: 'PRIVATE-SHARED', baselineComparison: 'PRIVATE-DIFF' }, { readCandidate: async () => assert.fail() }, undefined, active);
  const { call, state } = idExchange(value, view);
  const first = await call('verify_list', { id: 'index', items: [] });
  assert.ok(first.body.next);
  const later = await call('verify_list', first.body.next, false);
  const unissued = later.body.entries[0].id;
  const wrong = await call('verify_read', { id: unissued, items });
  assert.equal(wrong.reply.ok, false);
  assert.ok(!wrong.reply.message.includes(unissued));
  assert.doesNotMatch(wrong.reply.message, /PRIVATE|\u202e/);
  const choices = wrong.body.suggestions;
  assert.equal(choices.length, 8);
  assert.equal(choices[0].id, first.body.entries[0].id);
  assert.ok(choices[0].name.endsWith('.py') && choices[0].name.includes('…'));
  assert.equal(Buffer.from(choices[0].name).toString(), choices[0].name);
  assert.equal(choices[1].id, first.body.entries[2].id);
  assert.equal(choices[1].name, undefined);
  await later.acknowledge();
  assert.equal((await call('verify_read', { id: unissued, items })).body.text, 'PRIVATE-CONTENT');
  // Synthetic oversized status padding exercises the serialized budget even
  // though ordinary contracts limit criterion counts and identifier lengths.
  const { suggestions, hint, ...fallback } = wrong.body;
  const space = 48 * 1024 - Buffer.byteLength(JSON.stringify(fallback)) - 3;
  state.pending.push('x'.repeat(space));
  const tight = await call('verify_read', { id: 'PRIVATE', items });
  assert.equal(Buffer.byteLength(tight.reply.message), 48 * 1024);
  assert.deepEqual(tight.body, { ...fallback, pending: state.pending });
  assert.match(tight.body.action, /verify_list/);
  t.diagnostic(JSON.stringify({ indexBytes: Buffer.byteLength(first.reply.message),
    rejectedBytes: Buffer.byteLength(wrong.reply.message), fallbackBytes: Buffer.byteLength(tight.reply.message) }));
});

test('F I2 · receipt paths and sources cannot inject labels, nameless documents keep their categories', async () => {
  const { value, evidence, items } = await frozenSession();
  const view = await sessionEvidence(value, { project: { projectRoot: value.projectRoot, deliveryId: value.id },
    candidate: value.integrated!.snapshot, checked: evidence.checked, dependencyInstalls: [], artifactEvidence: {},
    withArtifacts: rows => rows, shared: 'PRIVATE-SHARED', baselineComparison: 'PRIVATE-DIFF' },
  { readCandidate: async () => assert.fail() }, undefined, active);
  const receipt = view.entries.find(row => row.kind === 'receipt')!;
  receipt.entry = 'C:\\PRIVATE\\run.py';
  receipt.source = 'PRIVATE-SOURCE';
  receipt.items?.push('/PRIVATE/unrelated');
  view.entries[0].path = '/home/PRIVATE/body.py';
  const { call } = idExchange(value, view);
  await call('verify_list', { id: 'index', items: [] });
  const rejected = await call('verify_receipt', { id: 'PRIVATE-REQUEST', channel: 'stdout', items });
  assert.doesNotMatch(rejected.reply.message, /PRIVATE|run\.py|body\.py/);
  const [run, source, , shared, diff] = rejected.body.suggestions;
  assert.equal(run.id, receipt.id);
  assert.equal(run.name, undefined);
  assert.equal(source.name, undefined);
  assert.deepEqual([shared.kind, diff.kind], ['shared', 'diff']);
});

