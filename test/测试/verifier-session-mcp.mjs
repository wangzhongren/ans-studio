// The caller owns the SDK transport. No launch secret, endpoint or task payload is logged.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { join, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { execFileSync } from 'node:child_process';

export const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const check = (valid, code) => { if (!valid) throw new Error(code); };
const digest = /^[a-f0-9]{64}$/;
const retry = status => status.decision?.options?.filter(x => x.optionId === 'retry' && x.requiresDetail === false).length === 1;

export function original(group, folder) {
  check(['A','B','C','D'].includes(group), 'group');
  const manifest = readFileSync(new URL('../../release-output/verifier-read-1217-check/Q/q0-readonly.json', import.meta.url));
  check(sha(manifest) === 'c3f1c46658b3d0c14ee5b4fce80e4550ec8a90fe2c12a3568531e2f8644b1b4d', 'manifest');
  const expected = JSON.parse(manifest)[group];
  const bytes = readFileSync(join(folder, group + '.json'));
  check(sha(bytes) === expected.rowSha, 'copy');
  const task = JSON.parse(bytes);
  check(task.id === expected.task && task.integrated.snapshot.id === expected.candidate
    && task.approval.jobId === expected.job && task.requestId === 'mistbell1216-' + group + '-v1', 'task');
  const worker = task.jobs.findLast(j => j.kind === 'worker');
  const job = task.jobs.at(-1);
  const hash = value => sha(JSON.stringify(value));
  const previous = job.verifierMigration;
  check(job.id === expected.job && job.attempt === expected.attempt && !job.verifierReadRetry
    && job.revisionId === task.revisionId && previous.attempt + 1 === job.attempt
    && hash(previous) === expected.migrationSha && hash(job.failures) === expected.failuresSha
    && hash(task.decisions) === expected.decisionsSha && task.decisions.at(-1).id === previous.approvalId
    && job.exploration.seal === expected.recomputedSeal && hash(job.exploration.binding) === expected.bindingSha
    && hash(task.approval.id) === expected.cardHash && task.approval.id !== previous.approvalId
    && task.approval.id === hash([task.id,job.id,'recovery',job.attempt,job.failures.length]), 'migration');
  const receipt = worker.tests.at(-1);
  check(hash(receipt) === expected.selfTestSha && receipt.strictAudit.digest === expected.auditDigest && receipt.strictAudit.status === 'passed'
    && receipt.writeAuditPassed && receipt.process.started && receipt.outcome.exitCode === 0
    && receipt.inputs.length === 2 && receipt.inputs.every(x => expected.inputHashes[x.path] === x.sha256)
    && Object.values(expected.checked).every(Boolean), 'copy-receipt');
  return { task, worker, receipt, expected };
}

// The sole live baseline for the ID recovery. Earlier fixtures stay offline.
export function idOriginal(group, folder) {
  check(group === 'D', 'group');
  const live = readFileSync(new URL('../../docs/acceptance/2026-12-17-verifier-read-live.json', import.meta.url));
  check(sha(live) === 'd269ccf5bf17b46fef15ed6f6303a23edd192693abf285330970b7a45083353b', 'live');
  const expected = JSON.parse(live).groups.D;
  const bytes = readFileSync(join(folder, 'D.json'));
  check(sha(bytes) === expected.rowSha, 'copy');
  const task = JSON.parse(bytes);
  const job = task.jobs.at(-1), state = job.exploration;
  const worker = task.jobs.findLast(row => row.kind === 'worker'), receipt = worker.tests.at(-1);
  const hash = value => sha(JSON.stringify(value));
  check(task.id === expected.task && task.requestId === 'mistbell1216-D-v1' && job.id === expected.job
    && task.approval.jobId === job.id && job.attempt === expected.attempt && job.revisionId === task.revisionId
    && job.baseId === expected.candidate && task.integrated.snapshot.id === job.baseId
    && task.approval.id === hash([task.id,job.id,'recovery',job.attempt,job.failures.length])
    && task.approval.id.startsWith(expected.cardPrefix) && !job.verifierIdRetry
    && job.verifierReadRetry.seal === expected.previousSeal && state.seal === expected.seal
    && state.seal === hash({...state,seal:undefined}) && state.pending.length === expected.pending
    && state.stalled === 4 && state.corrections === 4 && job.corrections === 3, 'id-card');
  check(hash(receipt) === 'f1c8b81073d6c42d4e2192fc3dd5e77b9afb7bd86ff6425f1e20669b789a20fd'
    && receipt.inputs.length === 2 && receipt.strictAudit.status === 'passed' && receipt.process.started
    && receipt.writeAuditPassed && receipt.outcome.exitCode === 0, 'copy-receipt');
  return { task, worker, receipt, expected: { ...expected, count:expected.pending,
    inputHashes:Object.fromEntries(receipt.inputs.map(x=>[x.path,x.sha256])), auditDigest:receipt.strictAudit.digest,
    originSha:'eb3ac470c7d8a8d05e33691c2930654d1af86c3bd0a7e544724a2767ee5f1cc8' } };
}

export function verifierClient(client, folder, baseline = original) {
  const sent = new Set();
  const invoke = async (name, args) => {
    const reply = await client.callTool({ name, arguments: args });
    check(!reply.isError && reply.structuredContent?.ok === true, 'tool-' + name);
    return reply.structuredContent.value;
  };
  return async function inspect(group, projectId, { renew = false, refresh = 40, review, follow = false } = {}) {
    const { task, worker, receipt, expected } = baseline(group, folder);
    const listed = await invoke('ans_list_projects', {});
    if (projectId === undefined) {
      const matches = listed.projects.filter(p => p.name === group);
      check(matches.length === 1 && /^launch-[A-Za-z0-9_-]{43}$/.test(matches[0].projectId), 'project-name');
      projectId = matches[0].projectId;
    }
    check(typeof projectId === 'string' && projectId && listed.projects.filter(p => p.projectId === projectId).length === 1, 'project');
    const read = async name => {
      const response = await invoke(name, { id: task.id, idType: 'taskId', projectId });
      check(response.taskId === task.id && response.originalRequestId === task.requestId
        && response.requestId === task.requestId && response.sharedContract?.digest === task.sharedContract.digest, 'identity');
      if (baseline === idOriginal) check(response.sharedContract.contractId === task.sharedContract.contractId
        && response.sharedContract.version === task.sharedContract.version, 'contract-version');
      return response;
    };
    const status = () => read('ans_get_task_status');
    const result = () => read('ans_get_task_result');
    if (follow) {
      const state = await status();
      const output = await result();
      check(state.status === output.status && output.candidate?.id === expected.candidate, 'readback');
      const rows = output.verification?.rows ?? [];
      const counts = ['pass','missing','defect'].map(kind => rows.filter(row => row.status === kind).length);
      check(counts.reduce((a,b)=>a+b,0) === rows.length && rows.length <= expected.count
        && new Set(rows.map(row => row.id)).size === rows.length
        && rows.every(row => task.contract.value.acceptance.some(rule => row.id === rule.id))
        && (!output.verification || output.verification.candidateId === expected.candidate), 'rows');
      const statusCode = ['attention','delivered','awaiting_approval','verifying','executing','canceled'].find(code => state.status === code);
      check(statusCode, 'state');
      const card = ['contract','delivery','issue','change'].find(code => state.decision?.kind === code);
      const receipt = output.receipt?.digest;
      if (receipt || statusCode === 'delivered') check(digest.test(receipt) && output.receipt.files.length === 2
        && Object.keys(expected.inputHashes).every(file => output.receipt.files.includes(file)), 'delivery');
      return { group, status:statusCode, card, candidate:expected.candidate, receipt,
        pass:counts[0], missing:counts[1], defect:counts[2], pending:expected.count - rows.length };
    }
    const validate = s => check(s.status === 'attention' && s.blocker?.jobId === expected.job
      && s.blocker.jobKind === 'verification' && s.workOrder.runtime === 'claude'
      && s.workOrder.jobs.active === 0 && s.workOrder.jobs.queued === 0
      && s.decision?.kind === 'issue' && s.decision.approvalId === task.approval.id
      && s.decision.basis?.issue?.attempt === expected.attempt && s.decision.basis.issue.jobKind === 'verification'
      && s.decision.basis.executionContract?.digest === task.contract.digest
      && (baseline !== idOriginal || s.decision.options.filter(o=>o.optionId==='retry').length <= 1)
      && digest.test(s.decision.decisionDigest), 'card');
    let card = await status();
    validate(card);
    const initial = retry(card);
    let reads = 1;
    while (!retry(card) && reads <= refresh) {
      await wait(100);
      card = await status();
      reads++;
      validate(card);
    }
    check(retry(card), 'not-offered');
    const evidence = await result();
    check(evidence.status === 'attention' && !evidence.verification && !evidence.receipt
      && evidence.candidate?.id === expected.candidate, 'candidate');
    const tests = evidence.selfTests.filter(x => x.toolCallId === receipt.toolCallId);
    // Old discover has no explicit entry. The original pinned copy and the host's
    // successful full migration preflight are both required even when absent here.
    if (tests.length || group !== 'A') {
      const test = tests[0];
      check(tests.length === 1 && test.scope === 'candidate' && test.jobId === worker.id
        && test.candidateId === expected.candidate && test.writeAuditPassed && test.exitCode === 0
        && test.auditDigest === expected.auditDigest && test.inputs.some(x => x.path.startsWith('test/')
          && x.sha256 === expected.inputHashes[x.path]), 'receipt');
    } else check(expected.entryCount === 0 && expected.checked.entryExpected, 'discovery');
    const last = await status();
    validate(last);
    const { decisionDigest, approvalId } = last.decision;
    check(retry(last) && card.decision.decisionDigest === decisionDigest, 'stale');
    const summary = { group, initial, reads, attempt:expected.attempt, cardPrefix:expected.cardPrefix,
      candidate: expected.candidate, projection: tests.length, decisionSha: sha(decisionDigest) };
    if (renew !== true) return summary;
    check(review === summary.decisionSha, 'review-stale');
    check(!sent.has(task.id), 'already-sent');
    sent.add(task.id);
    try {
      const answer = await invoke('ans_decide_task', { projectId, taskId: task.id, approvalId, decisionDigest, optionId: 'retry' });
      check(answer.taskId === task.id && answer.requestId === task.requestId, 'response');
      return { ...summary, decision: 'acknowledged' };
    } catch {
      const observed = await Promise.allSettled([status(), result()]);
      return { ...summary, decision: 'unconfirmed', readbacks: observed.filter(x => x.status === 'fulfilled').length };
    }
  };
}

// Retain the copied client in this process. Only the explicit first read starts
// stdio, so an old desktop can exit before the replacement bridge is opened.
export function retainedClient(text, expectedExe, expectedProfile, folder, connect, baseline = original) {
  let server;
  try { server = JSON.parse(text).mcpServers['ans-studio']; } catch { throw new Error('configuration'); }
  const bridge = win32.join(win32.dirname(expectedExe),'resources','app','app','desktop','external-ai-mcp.mjs');
  const env = server?.env;
  const samePath = (a,b) => typeof a === 'string' && a.toLowerCase() === b.toLowerCase();
  const opaque = /^[a-zA-Z0-9_-]{43}$/;
  check(samePath(server?.command, expectedExe) && Array.isArray(server.args) && server.args.length === 1
    && samePath(server.args[0],bridge) && env?.ELECTRON_RUN_AS_NODE === '1' && env.ANS_MCP_LAUNCH_CLIENT === '1'
    && samePath(env.ANS_MCP_LAUNCH_PROFILE,expectedProfile) && opaque.test(env.ANS_MCP_LAUNCH_ID)
    && opaque.test(env.ANS_MCP_LAUNCH_SECRET) && Object.keys(env).length === 5, 'configuration');
  const reviews = new Map();
  let client, inspect, closed = false;
  return {
    async run(line) {
      const match = /^(check|renew|read) ([ABCD])$/.exec(line);
      check(match && !closed && (baseline !== idOriginal || match[2] === 'D'), 'instruction');
      const [,action,group] = match;
      if (action === 'renew') check(reviews.has(group), 'check-first');
      if (!client) {
        client = await connect({ command:expectedExe, args:[bridge], env, stderr:'ignore' });
        inspect = verifierClient(client,folder,baseline);
      }
      const review = reviews.get(group);
      reviews.delete(group);
      const answer = await inspect(group,undefined,{ review, renew:action === 'renew', follow:action === 'read' });
      if (action === 'check') reviews.set(group,answer.decisionSha);
      return answer;
    },
    async close() { closed = true; await client?.close(); },
  };
}

async function connect(options) {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const client = new Client({ name:'ans-verifier-session-test', version:'1.0' });
  try {
    await client.connect(new StdioClientTransport(options));
    return client;
  } catch {
    await client.close();
    throw new Error('stdio');
  }
}

async function hold(folder) {
  check(process.platform === 'win32' && folder, 'platform');
  idOriginal('D',folder);
  const expected = fileURLToPath(new URL('../../release-output/slipstream-local-win/win-unpacked/ANS Studio.exe',import.meta.url));
  const profile = join(process.env.APPDATA,'ans-cli');
  const copy = execFileSync(join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
    ['-NoProfile','-NonInteractive','-Command','[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Clipboard -Raw'],
    { encoding:'utf8', windowsHide:true, stdio:['ignore','pipe','ignore'], maxBuffer:16384 });
  const session = retainedClient(copy,expected,profile,folder,connect,idOriginal);
  const input = createInterface({ input:process.stdin, terminal:false });
  console.log('HELD');
  try {
    for await (const command of input) {
      if (command === 'quit') break;
      try {
        // Keep each fragment below the Windows PTY wrap column.
        const output = JSON.stringify(await session.run(command));
        console.log(output.match(/.{1,60}/g).join('\n'));
      }
      catch { console.log('STOPPED'); }
    }
  } finally { input.close(); await session.close(); }
}

if (import.meta.main && process.argv[2] === '--hold') {
  try { await hold(process.argv[3]); }
  catch { console.log('UNAVAILABLE'); process.exitCode = 1; }
}
