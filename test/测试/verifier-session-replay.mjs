// Isolated application replay only. No game execution, client launch or network.
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { join, relative, dirname, sep } from 'node:path';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { setTimeout as wait } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { idOriginal, original, sha, retainedClient } from './verifier-session-mcp.mjs';

const idRecovery = process.argv.at(-1) === '--id';
if (idRecovery) process.argv.pop();
const baseline = idRecovery ? idOriginal : original;
const renewal = idRecovery ? 'verifierIdRetry' : 'verifierReadRetry';
const folder = process.argv[2];
const archive = process.argv[3];
const app = realpathSync(process.argv[4] ?? '.');
const packaged = !!process.argv[4];
const modules = new Map();
const check = (v, name) => { if (!v) throw new Error(name); };
if (packaged) {
  check(realpathSync(join(dirname(process.execPath),'resources','app')) === app, 'executable-root');
  registerHooks({ resolve(specifier, context, next) {
    const result = next(specifier, context);
    if (result.url.startsWith('file:')) {
      const path = realpathSync(fileURLToPath(result.url));
      check(path.startsWith(app + sep), 'outside-package');
      const name = relative(app,path).split(sep).join('/');
      if (!modules.has(name)) {
        const hash = sha(readFileSync(path));
        if (/^(app\/desktop|src)\//.test(name)) {
          check(sha(readFileSync(new URL('../../' + name, import.meta.url))) === hash, 'source-mismatch');
        }
        modules.set(name,hash);
      }
    }
    return result;
  } });
}
const load = file => import(pathToFileURL(join(app, file + '.ts')).href);
const desktop = name => load('app/desktop/' + name);
const { DesktopDirectDelivery, directDeliveryWorkspace } = await desktop('direct-delivery');
const { runDirectRole } = await desktop('direct-delivery-roles');
const { createDirectFilePort } = await desktop('direct-delivery-files');
const { stable } = await desktop('direct-delivery-file-store');
const { exploreEvidence } = await desktop('direct-delivery-explore-evidence');
const { sessionEvidence } = await desktop('direct-delivery-session-evidence');
const { replayReadAttempt } = await desktop('direct-delivery-session-recovery');
const { checkExploration } = await desktop('direct-delivery-explore-host');
const { candidateProofs, verificationBaselineComparison } = await desktop('direct-delivery-verification');
const { SharedContractStore } = await desktop('shared-contract-store');
const { SharedContracts } = await desktop('shared-contract');
const { createDirectDeliveryLedger } = await load('src/provider/direct-delivery/public');
const { createEventQueue } = await load('src/common/runtime-core/event-queue');
const { receiptDigest, DirectDeliveryService } = await load('src/pipeline/orchestration/direct-delivery');
const unwrap = x => { check(x.ok, x.code); return x.value; };
const print = row => console.log(JSON.stringify(row));
const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'ans-q1-')));
const profiles = {};
for (const group of idRecovery ? ['owner','D'] : 'ABCD') {
  const root = join(tmp, group);
  mkdirSync(root);
  profiles[group] = directDeliveryWorkspace(root);
}

function freeze(value, root, project, expected, group) {
  const { id, base, integrated: { snapshot } } = value;
  const dir = join(root, 'direct-files', sha(stable([project.projectRoot, id])).slice(0,24));
  for (const child of ['blobs','snapshots']) mkdirSync(join(dir, child), { recursive: true });
  check(!base.files.length && snapshot.files.length === 2, 'inventory');
  for (const { operationId, files, id: hash } of [base, snapshot]) {
    check(sha(stable({ operationId, files })) === hash, 'snapshot');
    writeFileSync(join(dir, 'snapshots', sha(operationId) + '.json'), stable({ id: hash, operationId, files }));
  }
  const source = join(archive,'Evidence','frozen',group+'-'+snapshot.id.slice(0,12));
  check(sha(readFileSync(join(source,'origin.json'))) === expected.originSha, 'origin');
  for (const file of snapshot.files) {
    check(/^(?:test\/\w+\/)?\w+\.py$/.test(file.path), 'input');
    const bytes = readFileSync(join(source, file.path));
    check(bytes.length === file.size && sha(bytes) === file.sha256 && expected.inputHashes[file.path] === file.sha256, 'file');
    writeFileSync(join(dir, 'blobs', file.sha256), bytes);
  }
  return join(dir, 'blobs', snapshot.files[0].sha256);
}

function contract(root, value, project, client) {
  const data = JSON.stringify({ body: readFileSync(join(archive,'docs','planning','api-v1.txt'), 'utf8').trim() });
  const ref = value.sharedContract;
  check(sha(data) === ref.digest, 'contract');
  const store = new SharedContractStore(root);
  const binding = { target: project.identity, client, ...ref };
  try {
    store.publish(client, (profiles.owner ?? profiles.A).identity, ref, data);
    store.bind(binding);
    store.reserve(binding, value.requestId);
    store.attach(project.identity, value.requestId, value.id);
  } finally { store.close(); }
  const shared = new SharedContracts(root);
  try { return shared.prompt({ ...value, identity: project.identity }); } finally { shared.close(); }
}

// First reproduce the unchanged v1 basis and fingerprint in memory, never opening
// paths from the row. A different isolated directory necessarily has a new identity.
async function oldProof(value, files, project, shared, prior) {
  const job = value.jobs.at(-1);
  const candidate = value.integrated.snapshot;
  const read = { projectRoot: project.projectRoot, deliveryId: value.id };
  const preview = unwrap(await files.preview({ ...read, baseline: value.base, candidate,
    writePaths: value.contract.value.roles.flatMap(role => role.writePaths) }));
  const artifactEvidence = unwrap(await files.readCommandArtifacts({ ...read, candidate, artifacts: [], receipts: [] }, () => true));
  const checked = unwrap(await files.readCandidate({ ...read, snapshot: candidate, paths: candidate.files.map(x => x.path), evidence: 'verification' }));
  const proofs = candidateProofs(value, candidate, checked, 'verified-file-port-readback');
  const basis = receiptDigest([candidate.id, value.contract.digest, proofs.map(check => ({
    criterionId: check.criterionId, evidence: check.proofs.map(proof => proof.id).sort(),
    missing: [...check.missing].sort(), retestPaths: [...check.retestPaths].sort(),
  })).sort((a,b) => a.criterionId.localeCompare(b.criterionId))]);
  const paths = new Set(proofs.flatMap(proof => proof.paths ?? []));
  const baselineComparison = verificationBaselineComparison(value.base, candidate, preview, paths);
  const inputs = { project: { ...read, projectRoot:value.projectRoot }, candidate, checked, preview, proofs, shared, baselineComparison,
    dependencyInstalls: [], artifactEvidence, withArtifacts: p => p };
  const evidence = await exploreEvidence(value, inputs, {}, undefined, () => true);
  const state = job.verifierMigration.legacy;
  if (prior) {
    const ids = new Map(prior.entries.map((entry,i) => [entry.id,evidence.entries[i].id]));
    const translate = r => ({ ...r, id:ids.get(r.id) ?? r.id });
    const issued = [];
    state.seen = state.seen.map(previous => {
      const batch = evidence.take([translate(previous.request)],issued,previous.limit+2);
      const [now] = batch.seen;
      check(now && ['limit','bytes','line','offset','end','sha256'].every(k=>now[k]===previous[k]),'page-remap');
      issued.push(...batch.issued);
      return now;
    });
    state.issued = state.issued.map(id => ids.get(id));
    state.requests = state.requests.map(translate);
    check(state.issued.every(id=>issued.includes(id)) && !state.rows.length,'remap');
  }
  checkExploration(state, candidate.id, [], evidence, true);
  const fingerprint = port => receiptDigest([value.id, value.identity, value.runtime, value.revisionId, job.id, job.baseId,
    value.contract, value.base, candidate, basis, [], preview, artifactEvidence, undefined,
    checked.map(file => file.path), port.fingerprint, shared]);
  const session = await sessionEvidence(value,inputs,{},undefined,()=>true);
  const history = idRecovery ? [job.verifierReadRetry.previous, job.exploration] : [job.exploration];
  function remap(progress) {
    // Reissue only successful pages for the temporary workspace. Rejected
    // arguments were never retained, so their digests remain opaque metadata.
    const ids = new Map(prior.session.entries.map((entry,i)=>[entry.id,session.entries[i].id]));
    progress.binding.projectId = value.identity;
    progress.delivered = [];
    for (const call of progress.calls.filter(call=>call.ok)) {
      const {op,id,...rest} = call.page.request;
      const args = { ...rest,id:op==='list' ? id : ids.get(id) };
      if (call.page.channel) args.channel = call.page.channel;
      const event = { phase:'request',callId:call.callId,requestId:call.callId,binding:progress.binding,tool:call.tool,args };
      const {page,message}=session.prepare(event,progress.delivered);
      check(['line','end','offset','sha256'].every(k=>page[k]===call.page[k]),'mapped-range');
      Object.assign(call,{page,digest:receiptDigest(stable([event.binding,event.tool,args])),result:receiptDigest(message)});
      if (progress.exchanges) progress.exchanges.find(x=>x.callId===call.callId).digest = call.digest;
      progress.delivered.push(page);
    }
    progress.fingerprint = fingerprint(session);
    progress.seal = receiptDigest({...progress,seal:undefined});
  }
  if (prior) {
    history.forEach(remap);
    if (idRecovery) {
      job.verifierReadRetry.seal = history[0].seal;
      value.decisions.at(-1).verifierReadRetry.seal = history[0].seal;
    }
    state.fingerprint = job.verifierMigration.fingerprint = fingerprint(evidence);
  }
  check(fingerprint(evidence)===state.fingerprint,'legacy-fingerprint');
  check(DirectDeliveryService[renewal](value,job),'static-qualification');
  for (const progress of history) {
    const archived = {...job, attempt:progress.attempt, exploration:progress};
    check(replayReadAttempt(value,archived,session,fingerprint(session))===progress.seal,'v2-proof');
  }
  return { entries:evidence.entries, session, fingerprint:fingerprint(evidence) };
}

function negative(value) {
  const rejected = [];
  const cases = {
    digest: (_v,_j,e)=>delete e.calls.find(x=>!x.ok).digest,
    result: (_v,_j,e)=>e.calls.find(x=>!x.ok).result='0'.repeat(64),
    order: (_v,_j,e)=>e.delivered.reverse(),
    forged: (_v,_j,e)=>e.calls.find(x=>!x.ok).tool='verify_list',
    prior: v=>v.decisions.pop(),
    card: v=>v.approval.id='0'.repeat(64),
    timeout: (_v,j)=>j.failures.at(-1).timeout=true,
    blocked: (_v,j)=>j.failures.at(-1).recoveryBlocked=true,
    underway: (_v,j)=>j.lease='busy',
    ...idRecovery ? {
      exchange: (_v,_j,e)=>e.exchanges.pop(),
      tool: (_v,_j,e)=>e.calls.at(-1).tool='verify_read',
      sealed: (_v,j)=>j.verifierReadRetry.previous.calls.pop(),
      migrate: (_v,j)=>delete j.verifierMigration,
      submitted: (_v,_j,e)=>e.submissions.push({}),
      clock: v=>v.decisions.at(-1).at='1970-01-01T00:00:00Z',
      settled: v=>v.receipt={},
      conflicting: v=>v.change={},
      attempt: (_v,j)=>j.attempt++,
      wrongTail: (_v,_j,e)=>e.calls.at(-1).message=e.calls[4].message,
      repeated: (_v,j)=>j.verifierIdRetry={},
    } : {},
  };
  for (const [key,alter] of Object.entries(cases)) {
    const copy = structuredClone(value), job = copy.jobs.at(-1), e = job.exploration;
    alter(copy,job,e);
    e.seal = receiptDigest({...e,seal:undefined});
    check(!DirectDeliveryService[renewal](copy,job),'accepted-'+key);
    rejected.push(key);
  }
  return rejected;
}

function fixture(stats, snapshot) {
  return options => {
    check(options.runtime === 'claude' && ++stats.sessions === 1, 'provider');
    options.registerToolDisplayProfile({ credentials: [] });
    const queue = createEventQueue();
    stats.tools = options.tools.map(tool => tool.name);
    check(stats.tools.join() === 'verify_list,verify_search,verify_read,verify_receipt,verify_progress,verify_submit,verify_finish', 'tools');
    const use = async (name, args, ok = true) => {
      const tool = options.tools.find(x => x.name === name);
      const toolCallId = randomUUID();
      const result = await tool.handler({ name, args, toolCallId });
      stats.calls[name] = (stats.calls[name] ?? 0) + 1;
      check(result.ok === ok && Buffer.byteLength(result.message) <= 48 * 1024, 'result-' + name);
      if (ok) check(tool.confirmVerifierDelivery(result.verifierReplyId, toolCallId, result.message), 'confirm');
      return JSON.parse(result.message);
    };
    async function prompt(text) {
      try {
        check(++stats.prompts === 1 && Buffer.byteLength(text) <= 48 * 1024, 'prompt');
        const packet = JSON.parse(text.split('\n').at(-1));
        check(packet.candidate === stats.candidate && packet.pending.length === stats.count, 'packet');
        const { entries } = await use('verify_list', { id: 'index', items: [] });
        if (idRecovery) {
          const receipt = entries.find(e=>e.kind==='receipt');
          const search = id=>use('verify_search',{id,items:packet.pending,query:'def '},false);
          const unknown = await search('not-issued');
          const wrong = await search(receipt.id);
          check(wrong.field==='id' && !wrong.ref && wrong.pending.length===packet.pending.length
            && stable(wrong)===stable(unknown) && !stable(wrong).includes('not-issued'),'independent-suggestions');
          const ids = wrong.suggestions;
          check(ids.every(x=>entries.some(e=>e.id===x.id && e.readable))
            && ids.some(x=>x.id===receipt.id && x.tools.join()==='verify_receipt')
            && entries.filter(e=>e.kind==='file').every(e=>ids.some(x=>x.id===e.id
              && x.tools.join()==='verify_read,verify_search')), 'authorized-ids');
          stats.hints = { count:ids.length, bytes:Buffer.byteLength(JSON.stringify(wrong)), equal:true };
          if (stats.restart==='fail-again') {
            await search('not-issued');
            await search('not-issued');
            queue.push({ kind:'settled', summary:'no progress', detail:{ outcome:'completed' } });
            return;
          }
        }
        const pages = async entry => {
          const file = entry.kind === 'file';
          let next = { id: entry.id, items: entry.items ?? packet.pending,
            ...file ? {} : { channel: stats.group === 'A' ? 'stderr' : 'stdout' } };
          const ids = [];
          while (next) {
            const page = await use(file ? 'verify_read' : 'verify_receipt', next);
            check(page.ref && ids.length < 100, 'page');
            ids.push(page.ref);
            next = page.next;
          }
          return ids;
        };
        const files = entries.filter(e => e.kind === 'file');
        const hit = await use('verify_search', { id:files[1].id, items:packet.pending, query:'def ' });
        check(hit.text === 'def ', 'literal-search');
        if (idRecovery) {
          // confirmVerifierDelivery enqueues the event. Wait for its actual commit.
          for (let i=0;i<200 && !snapshot().jobs.at(-1).exploration.calls.at(-1).delivered;i++) await wait(10);
          const saved = snapshot().jobs.at(-1).exploration;
          check(saved.calls.at(-1).delivered && saved.stalled===0 && saved.corrections===0,'cleared');
          stats.cleared=true;
        }
        const business = await pages(files[0]);
        const script = await pages(files[1]);
        const output = [];
        for (const entry of entries.filter(e => e.source === 'execution')) output.push(...await pages(entry));
        const refs = (ids, use) => ids.map(id => ({ id, use }));
        for (const item of packet.criteria) {
          stats.item = item.id;
          const args = { id: item.id, status: 'pass', detail: 'Controlled structural replay only.', refs: item.behavioral
            ? [...refs(business,'implementation'), ...refs(script,'assertion'), ...refs(output,'result')]
            : refs(item.paths.includes(files[0].path) ? business : script,'evidence') };
          if (item.behavioral && !stats.rejected) {
            const wrong = await use('verify_submit', { ...args, refs: args.refs.filter(ref => ref.use !== 'result') }, false);
            check(wrong.pending.includes(item.id), 'wrong');
            stats.rejected = item.id;
          }
          const saved = await use('verify_submit', args);
          check(saved.accepted === item.id && snapshot().jobs.at(-1).exploration.rows.some(x => x.id === item.id), 'save');
        }
        check(!(await use('verify_progress', {})).pending.length, 'progress');
        check((await use('verify_finish', { summary: 'Isolated structural replay.' })).complete, 'finish');
        queue.push({ kind: 'settled', summary: 'completed', detail: { outcome: 'completed' } });
      } catch (error) { stats.failure = safe(error); throw error; }
    }
    return { async composeContext(role) { return { systemPrompt: role.cardText }; }, async bindRole(role) {
      check(role.id === 'verifier', 'role');
      return { prompt, events: () => queue.stream, async abort() { queue.close(); }, async dispose() { queue.close(); } };
    } };
  };
}
const safe = e => /^[a-z0-9_-]{1,80}$/i.test(e.message) ? e.message : e.name + '-' + sha(String(e.message)).slice(0,12);

async function run(group, stats) {
  const { task: value, expected } = baseline(group, folder);
  const project = { identity: profiles[group].identity, projectRoot: profiles[group].root };
  const { identity, projectRoot } = project;
  const root = join(tmp,'profile-' + group + (stats.restart ?? ''));
  mkdirSync(root);
  const files = createDirectFilePort(root, { windowsLocalAppData: tmp });
  const publish = files.publish;
  files.publish = async (...args) => {
    const answer = await publish(...args);
    if (!answer.ok) {
      stats.publishError = answer.code;
      stats.systemError = answer.message.match(/\b(?:EPERM|EACCES|ENOENT|EXDEV)\b/)?.[0];
    }
    return answer;
  };
  const blob = freeze(value,root,project,expected,group);
  const client = 'fixture';
  const shared = contract(root,value,project,client);
  const job = value.jobs.at(-1);
  const prior = await oldProof(value,files,project,shared);
  if (idRecovery) {
    const e = job.exploration;
    check(!e.calls[4].ok && JSON.parse(e.calls[4].message).field==='end'
      && e.calls[5].ok && e.exchanges[5].content && e.exchanges[5].phase==='confirmed'
      && e.calls.slice(-4).every((c,i)=>!c.ok && c.digest===expected.tail_call_bindingDigest_resultDigest_stalled[i][1]
        && c.result===expected.tail_call_bindingDigest_resultDigest_stalled[i][2]),'F2');
    stats.originalReadSeal=job.verifierReadRetry.seal;
    stats.originalAttempt=job.attempt;
  }
  stats.denied = negative(value);
  stats.archived = { seal:job.exploration.seal, pages:job.exploration.delivered.length,
    rejected:job.exploration.calls.filter(call=>!call.ok && !call.page).length };
  const originalFingerprint = prior.fingerprint;
  check(originalFingerprint === job.verifierMigration.fingerprint,'old-fingerprint');
  stats.originalFingerprint = originalFingerprint;
  Object.assign(value, project);
  for (const row of value.jobs) {
    if (!row.binding) continue;
    const workspaceRoot = join(tmp, 'workspace-' + randomUUID());
    for (const binding of [row.binding,row.workerReceipt?.binding]) if (binding) Object.assign(binding,{ projectRoot, workspaceRoot });
    for (const receipt of row.tests ?? []) receipt.cwd = workspaceRoot;
  }
  await oldProof(value,files,project,shared,prior);
  stats.isolatedFingerprint = job.exploration.fingerprint;
  stats.reboundSeal = job.exploration.seal;
  stats.reboundLegacy = job.verifierMigration.fingerprint;
  const ledger = createDirectDeliveryLedger(root);
  ledger.create(projectRoot,value.requestId,value);
  const snapshot = () => ledger.latest(projectRoot);
  const idFor = key => 'launch-' + key.repeat(43);
  const projectId = idFor(group);
  const map = fn => new Map(Object.entries(profiles).map(([key,p]) => [p.identity,fn(key,p)]));
  const scope = { target: identity, client, projects: map(idFor), grants: map(key=>'grant-'+key), roots: map((_,p)=>p.root) };
  let active = true;
  const selection = { identity, projectRoot, canonicalRoot: projectRoot, selectionId:'fixture', selectedAt:'now',
    contractScope:scope, decisionAccess:{ id:'fixture',active:()=>active,currentScope:()=>scope } };
  const ports = { project:{ projectRoot,skillRoot:projectRoot,roles:{} }, decisionMode:()=>({ enabled:false }),
    runtimeOptions:{ providerFactories:{ claude:fixture(stats,snapshot) } },
    shellOperatorChannel:async()=>{ throw new Error('unexpected-shell'); } };
  const open = () => new DesktopDirectDelivery({ root, files, contractScope:()=>scope, runRole:input=>{
    check(input.roleId==='verifier' && input.runtime==='claude' && input.runtimeOptions?.providerFactories?.claude,'dispatch');
    const start = snapshot().jobs.at(-1).exploration;
    check(!start.feedback && !start.delivered.length && !start.calls.length && !start.corrections
      && !start.stalled && start.pending.length===expected.count,'fresh-attempt');
    return runDirectRole(input);
  } });
  let host = open();
  const restartAt = stats.restart === 'fail-again' ? undefined : stats.restart ?? { A:'queued', B:'active' }[group];
  const proto = Object.getPrototypeOf(ledger), update = proto.update;
  let checkpoint, closing;
  if (restartAt) proto.update = function(...args) {
    const record = update.apply(this,args);
    const latest = record.jobs.at(-1);
    if (!checkpoint && latest[renewal] && latest.status===restartAt) {
      checkpoint = structuredClone(record);
      closing = host.close();
    }
    return record;
  };
  const status = () => host.externalAiTask({ name:'ans_get_task_status', arguments:{ id:value.id, idType:'taskId' } },selection,'claude',ports);
  let request;
  const transport = { async callTool(call) {
    if (call.name === 'ans_list_projects') return { structuredContent:{ ok:true,value:{ projects:[{ projectId,name:group }] } } };
    const { projectId:id, ...args } = call.arguments;
    check(id === projectId,'project');
    const body = { name:call.name,arguments:args };
    if (call.name === 'ans_decide_task') {
      check(!request && args.optionId === 'retry','decision');
      request = body;
      const send = payload=>host.externalAiDecide(payload,selection,'claude',ports);
      for (const override of [{approvalId:job.verifierMigration.approvalId},{decisionDigest:'0'.repeat(64)},
        ...idRecovery ? [{approvalId:job.verifierReadRetry.approvalId}] : []])
        check(!(await send({...body,arguments:{...args,...override}})).ok,'stale-decision');
      if (idRecovery) {
        active=false;
        check(!(await send(body)).ok,'revoked-decision');
        active=true;
        const bytes=readFileSync(blob);
        writeFileSync(blob,'changed-after-preview');
        check(!(await send(body)).ok,'drift-decision');
        writeFileSync(blob,bytes);
        check(snapshot().approval.id===jobCard && !snapshot().jobs.at(-1)[renewal],'atomic-rejection');
        stats.submissionDenied=['revoked','changed','old-cards','wrong-digest'];
      }
      if (group==='D') {
        // Exercise two competing authorized transports only inside the fixture.
        const replies = await Promise.all([send(body),send(body)]);
        check(replies.filter(x=>x.ok).length===1,'concurrent');
        stats.concurrentAccepted=1;
        return { structuredContent:replies.find(x=>x.ok) };
      }
      return { structuredContent: await send(body) };
    }
    return { structuredContent:host.externalAiTask(body,selection,'claude',ports) };
  } };
  const exe = 'C:\\fixture\\ANS Studio.exe';
  const config = JSON.stringify({ mcpServers:{ 'ans-studio':{ command:exe,
    args:['C:\\fixture\\resources\\app\\app\\desktop\\external-ai-mcp.mjs'],env:{
      ELECTRON_RUN_AS_NODE:'1',ANS_MCP_LAUNCH_CLIENT:'1',ANS_MCP_LAUNCH_PROFILE:root,
      ANS_MCP_LAUNCH_ID:'x'.repeat(43),ANS_MCP_LAUNCH_SECRET:'y'.repeat(43),
    } } } });
  const jobCard=value.approval.id;
  const held = retainedClient(config,exe,root,folder,async () => ({ ...transport, async close() {} }),baseline);
  try {
    const noRetry = () => check(!unwrap(status()).decision.options.some(o => o.optionId === 'retry'),'early');
    noRetry();
    active = false;
    check(!status().ok,'revoked');
    const bytes = readFileSync(blob);
    writeFileSync(blob,'drift');
    active = true;
    noRetry();
    await wait(160);
    noRetry();
    writeFileSync(blob,bytes);
    stats.rejectedDrift = true;
    stats.check = await held.run('check ' + group);
    stats.decision = await held.run('renew ' + group);
    check(stats.decision.decision === 'acknowledged','decide');
    if (restartAt) {
      for (let i=0;!checkpoint && i<100;i++) await wait(20);
      check(checkpoint && !stats.sessions,'checkpoint');
      await closing;
      proto.update = update;
      const saved = checkpoint.jobs.at(-1);
      check(saved.exploration.seal===job.exploration.seal && saved.attempt===job.attempt+Number(restartAt==='active')
        && !!saved[renewal].deadline===(restartAt==='active'),'checkpoint-attempt');
      check(receiptDigest(snapshot())===receiptDigest(checkpoint),'checkpoint-committed');
      host = open();
      unwrap(await host.resume(ports));
      unwrap(await host.resume(ports));
      stats.resumed={phase:restartAt,attempt:saved.attempt,deadline:saved[renewal].deadline};
    }
    check(!(await host.externalAiDecide(request,selection,'claude',ports)).ok,'duplicate');
    stats.duplicateDenied = true;
    const observe = async () => {
      for (let i=0;i<1200;i++) {
        const task = snapshot();
        if (task.approval || task.closed) return task;
        await wait(50);
      }
      throw new Error('watchdog');
    };
    const task = await observe();
    const v = task.jobs.at(-1);
    const state = v.exploration;
    Object.assign(stats,{ approval:task.approval?.kind,attempt:v.attempt, rows:state?.rows?.length, deliveredPages:state?.delivered?.length,
      callsSaved:state?.calls?.length, submissions:state?.submissions?.length, report:task.publication?.reportDigest,
      stage: v.status, accepted:task.verification?.rows.filter(r=>r.status==='pass').length });
    const failedAgain=stats.restart==='fail-again';
    check(v.id===job.id && v.attempt===job.attempt+1
      && receiptDigest(failedAgain ? v.failures.slice(0,-1) : v.failures)===receiptDigest(job.failures)
      && receiptDigest(v.verifierMigration)===receiptDigest(job.verifierMigration)
      && receiptDigest(v[renewal].previous)===receiptDigest(job.exploration)
      && (!idRecovery || receiptDigest(v.verifierReadRetry)===receiptDigest(job.verifierReadRetry))
      && v[renewal].turnId===job.turnId && v[renewal].deadline===state.deadline
      && (!stats.resumed?.deadline || stats.resumed.deadline===state.deadline)
      && receiptDigest(task.decisions.slice(0,-1))===receiptDigest(value.decisions)
      && task.decisions.filter(d=>d.id===value.approval.id && d.actor==='mcp').length===1,'history');
    if (failedAgain) {
      check(v.status==='attention' && v.failures.length===job.failures.length+1 && state.stalled===4
        && state.corrections===4 && !state.rows.length && state.pending.length===19 && !task.publication
        && !task.receipt && !task.verification && !DirectDeliveryService.verifierIdRetry(task,v)
        && !DirectDeliveryService.mcpChoices(task).some(o=>o.id==='retry'),'retry-again');
      noRetry();
      stats.stopped={ stalled:state.stalled, corrections:state.corrections, pending:state.pending.length, retry:false };
      return;
    }
    check(task.approval?.kind==='delivery' && stats.accepted===stats.count && stats.submissions===stats.count
      && state.version===2 && state.summary && stats.deliveredPages>0,'settlement');
    // Local fixture customer only, after all items and the private report are present.
    unwrap(await host.decide(projectRoot,task.id,task.approval.id,'approve','',ports));
    const published = await observe();
    stats.closed=published.closed;
    stats.writeback=published.jobs.at(-1).status;
    const journal = join(dirname(dirname(blob)),'publications');
    const expectedReceipt = sha(stable([journal,task.approval.id,task.publication.digest]));
    check(published.closed==='delivered' && published.receipt && published.receipt.digest===expectedReceipt,'delivery');
    check(published.publication.decisionId === task.approval.id && published.decisions.some(d=>d.id===task.approval.id
      && d.option==='approve' && d.actor==='customer'), 'fixture-approval');
    for (const file of task.integrated.snapshot.files) check(sha(readFileSync(join(projectRoot,file.path)))===file.sha256,'landed');
    stats.files=task.integrated.snapshot.files.length;
    stats.receipt=published.receipt.digest;
    stats.final = await held.run('read ' + group);
    check(stats.final.pass === stats.count && stats.final.receipt === stats.receipt, 'readback');
  } finally { proto.update=update; await held.close(); await host.close(); ledger.close(); }
}

try {
  for (const group of idRecovery ? ['D'] : 'ABCD') for (const restart of idRecovery ? ['queued','active','fail-again'] : [undefined]) {
    if (restart) {
      const root = join(tmp,group+'-'+restart);
      mkdirSync(root);
      profiles[group]=directDeliveryWorkspace(root);
    }
    const { expected } = baseline(group,folder);
    const stats = { group, restart, controlledModel:true, simulatedApproval:true, count:expected.count,
      candidate:expected.candidate, sessions:0, prompts:0, calls:{} };
    try { await run(group,stats); }
    catch(e) {
      stats.error=safe(e);
      stats.where=e.stack?.split('\n').slice(1,5).map(x=>x.match(/[\w-]+\.[mt]?[js]+:\d+:\d+/)?.[0]);
      process.exitCode=1;
    }
    print(stats);
  }
  if (packaged) {
    const required = ['app/desktop/direct-delivery.ts','app/desktop/direct-delivery-session.ts',
      'app/desktop/direct-delivery-session-evidence.ts','app/desktop/direct-delivery-session-recovery.ts',
      'app/desktop/direct-delivery-explore-evidence-pages.ts','src/service/direct-delivery/public.ts','src/pipeline/orchestration/run-role.ts',
      'src/service/direct-delivery/reports.ts','src/provider/runtime/tools.ts'];
    check(required.every(file=>modules.has(file)), 'package-incomplete');
    print({ packaged:true, app:relative(process.cwd(),app), node:process.version, version:JSON.parse(readFileSync(join(app,'package.json'))).version,
      executable:sha(readFileSync(process.execPath)), loaded:modules.size, inventory:sha(stable([...modules].sort())),
      required:Object.fromEntries(required.map(name=>[name,modules.get(name)])) });
  }
} finally {
  if (dirname(tmp) === realpathSync.native(tmpdir()) && tmp.split(/[\\/]/).at(-1).startsWith('ans-q1-')) rmSync(tmp,{recursive:true,force:true});
}
