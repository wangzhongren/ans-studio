import type { DirectDelivery, DirectExecutionBatch, DirectExecutionNote, DirectExecutionProgress,
  DirectJob, DirectVerification } from '../../src/model/direct-delivery.ts';
import { criterionFingerprints, DirectDeliveryService, receiptDigest } from '../../src/pipeline/orchestration/direct-delivery.ts';
import { executionSources, locateExecution, type Fragment } from './direct-delivery-execution-evidence.ts';
import { fileDigest } from './direct-delivery-file-store.ts';
import type { SessionEvidence } from './direct-delivery-session-evidence.ts';
import { mainLocale } from './i18n.ts';
import messages from './direct-delivery-execution.json' with { type: 'json' };

type Rows = DirectVerification['rows'];
type Sheet = { items: { id: string; final: boolean }[]; parts: Fragment[] };
const correction = 'Correct the rejected batch.\n';
const same = (left: unknown, right: unknown) => receiptDigest(left) === receiptDigest(right);
const stale = (): never => { throw new Error(messages[mainLocale()].stale); };
const reject = (): never => { throw new Error(messages[mainLocale()].invalid); };

// Keep related criteria together where possible, splitting an oversized
// criterion into consecutive batches with exactly one final decision.
function* sheets(evidence: SessionEvidence, sources: ReturnType<typeof executionSources>) {
  let sheet: Sheet = { items: [], parts: [] };
  let bytes = 0;
  for (const [index, { id }] of evidence.items.entries()) {
    const parts = [...sources.fragments(index)];
    const sizes = parts.map(({ text, range }) => Buffer.byteLength(JSON.stringify({ text, ...range })) + 256);
    if (sheet.items.length && (sheet.items.length >= 8 || bytes + sizes.reduce((sum, size) => sum + size, 0) > 24000)) {
      yield sheet;
      sheet = { items: [], parts: [] };
      bytes = 0;
    }
    for (const [position, part] of parts.entries()) {
      if (bytes && bytes + sizes[position]! > 24000) {
        sheet.items.push({ id, final: false });
        yield sheet;
        sheet = { items: [], parts: [] };
        bytes = 0;
      }
      bytes += sizes[position]!;
      sheet.parts.push(part);
    }
    sheet.items.push({ id, final: true });
  }
  if (sheet.items.length) yield sheet;
}

function render(value: DirectDelivery, evidence: SessionEvidence, sheet: Sheet, batches: DirectExecutionBatch[]) {
  const items = sheet.items.map(({ id, final }) => {
    const criterion = value.contract!.value.acceptance.find(row => row.id === id)!;
    const item = evidence.items.find(row => row.id === id)!;
    const proof = evidence.proofs.find(row => row.criterionId === id)!;
    const previous = batches.flatMap(batch => batch.notes.filter(note => note.id === id));
    return { id, behavior: criterion.behavior, capability: criterion.capability, requiresTest: item.behavior,
      channel: item.channel, missing: item.missing, final, previous,
      observations: proof.observations?.map(({ itemId, roleId, entry, status }) => ({ itemId, roleId, entry, status })) };
  });
  const ranges = sheet.parts.map(({ range, entry, text, offset, partial }) =>
    ({ ...range, text, issuer: entry.issuer, ...(partial && { offset, partial }) }));
  return JSON.stringify({ candidate: value.integrated!.snapshot.id, batch: batches.length + 1,
    fingerprint: evidence.fingerprint, items, ranges });
}

function prompts(data: string) {
  return Object.values(messages).flatMap(({ prompt }) => [prompt + '\n' + data, correction + prompt + '\n' + data]);
}

// Recompute the exact body delivered at each turn. Subranges are resolved
// against that prefix, never the union of later (possibly unsent) batches.
function replay(value: DirectDelivery, job: DirectJob, evidence: SessionEvidence) {
  if (job.executionRule !== 1 || job.revisionId !== value.revisionId || job.baseId !== value.integrated?.snapshot.id
    || job.contractDigest !== value.contract?.digest || !DirectDeliveryService.consistentVersions(value)) return stale();
  const progress = job.executionProgress;
  const fingerprints = criterionFingerprints(evidence.proofs);
  if (progress && !same(progress.fingerprints, fingerprints)) return stale();
  const sources = executionSources(value, evidence);
  const sequence = sheets(evidence, sources);
  const batches: DirectExecutionBatch[] = [];
  const rows: Rows = [];
  const sent = new Map<string, Fragment>();
  const next = (): Sheet | undefined => {
    const sheet = sequence.next().value;
    if (!sheet) return;
    for (const part of sheet.parts) sent.set(part.range.id, part);
    return sheet;
  };
  function verify(row: Rows[number], note: DirectExecutionNote) {
    const refs = note.refs.map(id => sent.get(id) ?? stale());
    sources.verify(row, refs);
    rows.push(row);
  }
  for (const batch of progress?.batches ?? []) {
    const sheet = next();
    if (!sheet || !same(sheet.items.map(item => item.id), batch.items)
      || !same(sheet.parts.map(part => part.range), batch.ranges.slice(0, sheet.parts.length))
      || !prompts(render(value, evidence, sheet, batches)).some(prompt => fileDigest(prompt) === batch.promptDigest)
      || batch.notes.length !== sheet.items.length) return stale();
    for (const range of batch.ranges.slice(sheet.parts.length)) {
      const { path, line, end, use, proofId, channel } = range;
      const part = locateExecution(sent, range.criterionId, { path, line, end, use, proofId, channel });
      if (sent.has(range.id) || !same(part.range, range)) return stale();
      sent.set(range.id, part);
    }
    for (const [index, { id, final }] of sheet.items.entries()) {
      const note = batch.notes[index]!;
      if (note.id !== id || note.refs.some(ref => sent.get(ref)?.range.criterionId !== id)) return stale();
      if (final) verify(progress!.rows.find(row => row.id === id) ?? stale(), note);
    }
    batches.push(batch);
  }
  if (progress && (!same(rows, progress.rows)
    || !same(DirectDeliveryService.executionRows(value, job, evidence.proofs, batches, rows), rows))) return stale();
  const sheet = next();
  let data: string | undefined;
  if (sheet) data = render(value, evidence, sheet, batches);
  return { batches, rows, sent, fingerprints, verify, sheet, data };
}

export function executionPrompt(value: DirectDelivery, job: DirectJob, evidence: SessionEvidence) {
  const { data } = replay(value, job, evidence);
  if (data) return messages[mainLocale()].prompt + '\n' + data;
}

export function replayExecution(value: DirectDelivery, job: DirectJob, evidence: SessionEvidence): void {
  const { sheet, rows } = replay(value, job, evidence);
  if (sheet || !rows.length || rows.length !== value.contract!.value.acceptance.length) stale();
}

// Host calls this inside its lease-guarded transaction after refreshing all
// originals. No rejected, interrupted or unconfirmed turn advances the cursor.
export function recordExecutionBatch(value: DirectDelivery, job: DirectJob, evidence: SessionEvidence,
  turnId: string, prompt: string, response: string): DirectExecutionProgress {
  const { sheet, data, sent, batches, rows, fingerprints, verify } = replay(value, job, evidence);
  if (!sheet || !data || !turnId?.trim() || !prompts(data).includes(prompt)) return stale();
  const result = JSON.parse(response.trim().replace(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i, '$1'));
  if (!result || result.candidate !== job.baseId || !Array.isArray(result.rows)
    || result.rows.length !== sheet.items.length || Object.keys(result).length !== 2) return reject();
  const ranges = sheet.parts.map(part => part.range);
  const notes: DirectExecutionNote[] = [];
  for (const { id, final } of sheet.items) {
    const input = result.rows.find((row: unknown) => (row as Rows[number])?.id === id);
    if (!input || !Array.isArray(input.refs) || typeof input.detail !== 'string' || !input.detail.trim()
      || input.detail.length > 4000 || final === (input.status === 'continue')
      || Object.keys(input).some(key => !['id','status','detail','refs','repairPaths','evidence'].includes(key))
      || !final && (input.repairPaths !== undefined || input.evidence !== undefined)) return reject();
    const refs = input.refs.map((ref: unknown) => {
      const part = locateExecution(sent, id, ref);
      if (!sent.has(part.range.id)) {
        sent.set(part.range.id, part);
        ranges.push(part.range);
      }
      return part.range.id;
    });
    if (new Set(refs).size !== refs.length) return reject();
    const note = { id, detail: input.detail, refs };
    notes.push(note);
    if (final) {
      const { refs: _refs, ...row } = input;
      verify(row, note);
    }
  }
  batches.push({ turnId, promptDigest: fileDigest(prompt), responseDigest: fileDigest(response),
    items: sheet.items.map(item => item.id), ranges, notes });
  const checked = DirectDeliveryService.executionRows(value, job, evidence.proofs, batches, rows);
  return DirectDeliveryService.saveExecutionProgress(value, job, { version: 1, batches, rows: checked, fingerprints },
    job.executionProgress?.seal);
}
