import type { DirectDelivery, DirectJob, DirectPlanningBranch, DirectPlanningRound } from '../../src/model/direct-delivery.ts';
import { DirectDeliveryService, DirectPlanError, recordDeliveryActivity } from '../../src/pipeline/orchestration/direct-delivery.ts';
import { mainLocale, mainT } from './i18n.ts';
import messages from './direct-delivery-planning.json' with { type: 'json' };

type Options = {
  job: DirectJob;
  flowVersion?: DirectDelivery['flowVersion'];
  prompt: string;
  inputDigest: string;
  capacity: number;
  timeout: number;
  signal: AbortSignal;
  guard(): void;
  save(update: (value: DirectDelivery, job: DirectJob) => void): void;
  run(prompt: string, signal: AbortSignal, start: (turnId: string) => void, deadlineAt: number): Promise<string>;
};

function object(text: string): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1'));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* The existing contract reader diagnoses invalid final responses. */ }
}

function questions(text: string): DirectPlanningBranch[] | undefined {
  const data = object(text);
  if (!data || !Object.hasOwn(data, 'specialists')) return;
  const list = data.specialists;
  if (Object.keys(data).length !== 1 || !Array.isArray(list) || list.length < 2 || list.length > 4
    || list.some(row => !row || Object.keys(row).length !== 2 || typeof row.id !== 'string'
      || !/^[a-z][a-z0-9_-]{1,63}$/i.test(row.id) || typeof row.question !== 'string' || !row.question.trim())
    || new Set(list.map(row => row.id)).size !== list.length)
    throw new DirectPlanError([{ field: 'specialists', message: messages[mainLocale()].invalid }]);
  return list.map(({ id, question }) => ({ id, question, status: 'queued' }));
}

function suggestion(text: string) {
  const data = object(text);
  return data && Object.keys(data).length === 3 && ['advice', 'basis', 'openQuestions']
    .every(key => typeof data[key] === 'string' && !!data[key].trim()) ? data : undefined;
}

// The adapter may return after cancellation. Close the callback window before
// yielding the gap to the lead, even if the session ignores its abort signal.
async function turn(options: Options, prompt: string, signal: AbortSignal, deadlineAt: number, start: (id: string) => void) {
  options.guard();
  signal.throwIfAborted();
  let open = true;
  const stopped = Promise.withResolvers<never>();
  const abort = () => stopped.reject(signal.reason);
  signal.addEventListener('abort', abort, { once: true });
  try {
    const result = await Promise.race([stopped.promise, options.run(prompt, signal, id => {
      if (!open || signal.aborted) return;
      options.guard();
      start(id);
    }, deadlineAt)]);
    signal.throwIfAborted();
    options.guard();
    return result;
  } finally {
    open = false;
    signal.removeEventListener('abort', abort);
  }
}

export async function runPlanning(options: Options) {
  const { job, guard, inputDigest, prompt, save } = options;
  const copy = messages[mainLocale()];
  const rules = options.flowVersion ? copy.routing + copy.teams : copy.teams;
  let round = job.planningRound;
  const started = Date.now();
  const deadline = round?.deadline ?? started + options.timeout;
  const before = (end: number) => AbortSignal.any([options.signal, AbortSignal.timeout(Math.max(0, end - Date.now()))]);
  const leadSignal = AbortSignal.any([options.signal, AbortSignal.timeout(Math.max(0, deadline - started))]);
  const stale = () => new Error(mainT('main.directDelivery.workOrderChanged'));
  guard();
  if (round && (round.inputDigest !== inputDigest || deadline > Date.now() + options.timeout
    || round.branches.some(row => row.status === 'done' && (!row.turnId || !row.response || !suggestion(row.response)))))
    throw stale();
  if (job.response !== undefined) {
    if (round?.branches.some(row => row.status === 'queued' || row.status === 'active')) throw stale();
    return { text: job.response, expanded: !!round };
  }
  const lead = async (request: string) => {
    guard();
    if (Date.now() >= deadline) throw stale();
    save((_current, row) => { row.sent = true; });
    return turn(options, request, leadSignal, deadline, turnId => save((current, row) => {
      row.turnId = turnId;
      if (!job.changeId) recordDeliveryActivity(current, 'planning-started', row.id);
    }));
  };
  const finish = (text: string) => {
    guard();
    if (Date.now() >= deadline) throw stale();
    save((_current, row) => { row.response = text; });
    return { text, expanded: !!round };
  };
  const commit = (branches: DirectPlanningBranch[]) => {
    guard();
    save((current, row) => {
      round = DirectDeliveryService.savePlanningRound(current, row, { inputDigest, deadline, branches }, round?.seal);
      delete row.sent;
    });
  };
  if (!round) {
    const text = await lead(['[planning:lead]', rules, copy.lead, prompt].join('\n'));
    const branches = questions(text);
    if (!branches) return finish(text);
    commit(branches);
  }
  const branches = structuredClone((round as DirectPlanningRound).branches);
  const cutoff = deadline - Math.floor(options.timeout / 3);
  const signal = before(cutoff);
  await Promise.all(branches.map(async (branch, index) => {
    const { id, question } = branch;
    const fail = (detail: string) => {
      Object.assign(branch, { status: 'failed', detail, endedAt: Date.now() });
      commit(branches);
    };
    if (branch.status === 'done' || branch.status === 'failed') return;
    if (branch.status === 'active') return fail('interrupted');
    if (index >= options.capacity) return fail('capacity');
    if (Date.now() >= cutoff) return fail('timeout');
    branch.status = 'active';
    commit(branches);
    let response: string;
    try {
      response = await turn(options, ['[planning:specialist]', copy.specialist, prompt, copy.specialist,
        JSON.stringify({ id, question })].join('\n'), signal, cutoff, turnId => {
        if (branch.turnId || Date.now() >= cutoff) throw stale();
        Object.assign(branch, { turnId, startedAt: Date.now() });
        commit(branches);
      });
    } catch {
      guard();
      return fail(signal.aborted ? 'timeout' : branch.turnId ? 'runtime' : 'unavailable');
    }
    if (Date.now() >= cutoff) return fail('timeout');
    if (!branch.turnId || !suggestion(response)) return fail('invalid');
    Object.assign(branch, { status: 'done', response, endedAt: Date.now() });
    commit(branches);
  }));
  const reports = branches.map(({ id, question, response, detail }) =>
    ({ id, question, ...(response ? { report: suggestion(response) } : { gap: detail }) }));
  const text = await lead(['[planning:integrate]', rules, prompt, options.flowVersion ? copy.merge : copy.integrate, JSON.stringify(reports)].join('\n'));
  if (questions(text)) throw new DirectPlanError([{ field: 'specialists', message: copy.integrate }]);
  return finish(text);
}
