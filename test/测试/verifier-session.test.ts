import assert from 'node:assert/strict';
import test from 'node:test';
import { join, win32 } from 'node:path';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';

const { retainedClient, original, idOriginal, verifierClient } = await import(new URL('./verifier-session-mcp.mjs', import.meta.url).href);
const command = 'C:\\fixture\\ANS Studio.exe';
const profile = 'C:\\fixture\\temporary';
const bridge = win32.join(win32.dirname(command),'resources','app','app','desktop','external-ai-mcp.mjs');
const env = { ELECTRON_RUN_AS_NODE:'1', ANS_MCP_LAUNCH_CLIENT:'1', ANS_MCP_LAUNCH_PROFILE:profile,
  ANS_MCP_LAUNCH_ID:'i'.repeat(43), ANS_MCP_LAUNCH_SECRET:'s'.repeat(43) };
const config = (patch = {}) => JSON.stringify({ mcpServers:{ 'ans-studio':{ command,args:[bridge],env,...patch } } });

test('Holding a client starts no bridge, rejects other launch targets and never accepts arbitrary actions', async () => {
  let starts = 0;
  const connect = async () => { starts++; throw new Error('unexpected'); };
  for (const body of ['invalid',config({command:'elsewhere.exe'}),config({args:[bridge,'--other']}),
    config({env:{...env,NODE_OPTIONS:'unexpected'}}),config({env:{...env,ANS_MCP_LAUNCH_CLIENT:'0'}}),
    config({env:{...env,ANS_MCP_LAUNCH_PROFILE:'other'}})]) {
    assert.throws(()=>retainedClient(body,command,profile,'',connect),/configuration/);
  }
  const held = retainedClient(config(),command,profile,'',connect);
  for (const line of ['check E','renew A','approve A','check A more','ans_submit_task','renew D']) {
    await assert.rejects(held.run(line),/instruction|check-first/);
  }
  await held.close();
  await assert.rejects(held.run('read A'),/instruction/);
  assert.equal(starts,0);
});

test('A corrupted private input prevents even project listing', async t => {
  const dir = mkdtempSync(join(tmpdir(),'ans-q-client-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  writeFileSync(join(dir,'A.json'),'{}');
  let calls = 0;
  const inspect = verifierClient({ callTool() { calls++; } },dir);
  await assert.rejects(inspect('A','fixture'), /copy|ENOENT/);
  await assert.rejects(inspect('../A','fixture'), /group/);
  assert.equal(calls,0);
});

const folder = process.env.ANS_Q1_COPY;
const idFolder = process.env.ANS_ID_COPY;
test('ID recovery refuses other groups before connecting and rejects unreviewed decisions', async () => {
  let starts = 0;
  const held = retainedClient(config(),command,profile,idFolder,async () => { starts++; },idOriginal);
  for (const group of 'ABC') for (const action of ['check','renew','read'])
    await assert.rejects(held.run(action+' '+group),/instruction/);
  await assert.rejects(held.run('renew D'),/check-first/);
  await held.close();
  assert.equal(starts,0);
});

for (const [group,folder,load,card] of [
  ['B',process.env.ANS_Q1_COPY,original,'5e8d0710f497'],
  ['D',idFolder,idOriginal,'6c1e8d7e92a0'],
] as const)
test('Pinned '+group+' card rejects stale, wrong candidate and receipt. Uncertain decision is followed only by reads',
  { skip: !folder && 'Private Q0 rows not supplied' }, async () => {
    const {task,worker,receipt,expected} = load(group,folder);
    const projectId = 'launch-' + group.repeat(43);
    const identity = { taskId:task.id, requestId:task.requestId, originalRequestId:task.requestId, sharedContract:task.sharedContract };
    const status = { ...identity, status:'attention', blocker:{ jobId:expected.job, jobKind:'verification' },
      workOrder:{ runtime:'claude',jobs:{ active:0,queued:0 } }, decision:{ kind:'issue',approvalId:task.approval.id,
        decisionDigest:'1'.repeat(64),basis:{ issue:{ attempt:expected.attempt,jobKind:'verification' },
          executionContract:{ digest:task.contract.digest } }, options:[{ optionId:'retry',requiresDetail:false }] } };
    const evidence = { ...identity, status:'attention', candidate:{ id:expected.candidate },
      selfTests:[{ scope:'candidate',jobId:worker.id,candidateId:expected.candidate,toolCallId:receipt.toolCallId,
        writeAuditPassed:true,exitCode:0,auditDigest:expected.auditDigest,inputs:receipt.inputs }] };
    const calls:string[] = [];
    let mode = 'candidate';
    let reads = 0;
    const inspect = verifierClient({ async callTool({ name }: { name:string }) {
      calls.push(name);
      const ok = (value:unknown) => ({ structuredContent:{ ok:true,value } });
      if (name === 'ans_list_projects') return ok({ projects:[{ projectId,name:group }] });
      if (name === 'ans_get_task_status') {
        const copy = structuredClone(status);
        if (mode === 'stale' && ++reads===2) copy.decision.decisionDigest='2'.repeat(64);
        return ok(copy);
      }
      if (name === 'ans_get_task_result') {
        const copy = structuredClone(evidence);
        if (mode === 'candidate') copy.candidate.id='wrong';
        if (mode === 'receipt') copy.selfTests[0]!.auditDigest='wrong';
        return ok(copy);
      }
      throw new Error('lost');
    } },folder,load);
    const renew = (review?:string) => inspect(group,projectId,{ renew:true,review });
    await assert.rejects(renew(),/candidate/);
    mode='receipt';
    await assert.rejects(renew(),/receipt/);
    mode='stale';
    await assert.rejects(renew(),/stale/);
    assert.ok(!calls.includes('ans_decide_task'));
    mode='lost';
    const checked=await inspect(group,projectId);
    assert.equal(checked.cardPrefix,card);
    assert.equal(checked.attempt,4);
    const pinned=status.decision.approvalId;
    status.decision.approvalId=task.jobs.at(-1).verifierMigration.approvalId;
    await assert.rejects(renew(checked.decisionSha),/card/);
    status.decision.approvalId=pinned;
    await assert.rejects(renew(),/review-stale/);
    await assert.rejects(renew('0'.repeat(64)),/review-stale/);
    assert.ok(!calls.includes('ans_decide_task'));
    const reply=await renew(checked.decisionSha);
    assert.equal(reply.decision,'unconfirmed');
    assert.equal(reply.readbacks,2);
    assert.deepEqual(calls.slice(-3),['ans_decide_task','ans_get_task_status','ans_get_task_result']);
    await assert.rejects(renew(checked.decisionSha),/already-sent/);
    assert.equal(calls.filter(name=>name==='ans_decide_task').length,1);
  });

test('Renewed client pins each v2 row and rejects the earlier card set before connecting',
  { skip: !folder && 'Private Q0 rows not supplied' }, async () => {
    for (const group of 'ABCD') {
      const {expected,task}=original(group,folder);
      assert.equal(task.jobs.at(-1).attempt,expected.v2Attempt);
      assert.equal(expected.v2RefusedIndices.length,4);
      if (process.env.ANS_Q_PREVIOUS) assert.throws(()=>original(group,process.env.ANS_Q_PREVIOUS),/copy/);
    }
    let started=0, closed=0;
    for (const secret of ['x','y']) {
      const held=retainedClient(config({env:{...env,ANS_MCP_LAUNCH_SECRET:secret.repeat(43)}}),command,profile,folder,async () => {
        started++;
        return {async callTool(){ throw new Error('controlled'); }, async close(){ closed++; }};
      });
      assert.equal(started,closed);
      await assert.rejects(held.run('renew A'),/check-first/);
      await assert.rejects(held.run('check A'),/controlled/);
      await assert.rejects(held.run('renew A'),/check-first/);
      await held.close();
      await assert.rejects(held.run('read A'),/instruction/);
    }
    assert.equal(started,2);
    assert.equal(closed,2);
  });
