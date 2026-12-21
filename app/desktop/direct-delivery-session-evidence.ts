import type { DirectSessionSubmission } from '../../src/model/direct-delivery.ts';
import type { VerifierReference, VerifierSessionEvent, VerifierToolArgs } from '../../src/model/runtime.ts';
import { receiptDigest, reusableVerificationRows, sessionVerificationReport } from '../../src/pipeline/orchestration/direct-delivery.ts';
import { frozenEvidence } from './direct-delivery-explore-evidence.ts';
import { evidencePages, rejectRead, type Entry, type ExploreRequest, type Document } from './direct-delivery-explore-evidence-pages.ts';
import { fileDigest, stable } from './direct-delivery-file-store.ts';
import { checkJointReport, jointText } from './direct-delivery-joint-flow.ts';
import { sessionReceipts, validateCitations, type Citation } from './direct-delivery-session-receipts.ts';
import { candidateProofs } from './direct-delivery-verification.ts';

export { evidenceDiagnostic } from './direct-delivery-explore-evidence-pages.ts';

type Channel = VerifierToolArgs['verify_receipt']['channel'];
type Request = { request: ExploreRequest; channel?: Channel; callId: string; binding: string };
export type SessionPage = Request & {
  ref: string; digest: string; line?: number; end?: number; offset: number; sha256?: string;
  carried?: true;
};
export type SessionEvidence = Awaited<ReturnType<typeof sessionEvidence>>;
type Fragment = ReturnType<ReturnType<typeof evidencePages>['render']>;
type Page = { page: SessionPage; fragment: Fragment; message: string };
type Submission = VerifierToolArgs['verify_submit'];

function requireEvidence(ok: unknown, message = 'Invalid reference or range. Read the authorized page again.'): asserts ok {
  if (!ok) throw new Error(message);
}

function locate(part: Fragment, ref: VerifierReference) {
  const text = part.text!;
  const line = ref.line ?? part.line!;
  const offset = ref.offset ?? (line === part.line ? part.offset : 0);
  requireEvidence(Number.isSafeInteger(line) && line >= part.line! && line <= part.end!
    && Number.isSafeInteger(offset) && offset >= 0);
  const lines = text.split('\n');
  const row = line - part.line!;
  const col = offset - (row ? 0 : part.offset);
  requireEvidence(col >= 0 && col <= lines[row]!.length);
  const start = lines.slice(0, row).reduce((n, l) => n + l.length + 1, col);
  const end = ref.end ?? part.end!;
  requireEvidence(Number.isSafeInteger(end) && end >= line && end <= part.end!);
  const last = lines.slice(0, end - part.line! + 1).join('\n').length;
  const length = ref.length ?? last - start;
  requireEvidence(Number.isSafeInteger(length) && length > 0 && length <= last - start);
  const quote = text.slice(start, start + length);
  requireEvidence(quote.trim() && Buffer.from(quote).toString() === quote);
  return { line, offset, quote };
}

// The host persists the prepared page separately. Only delivered pages enter
// this replay log. Directory grants and references are reconstructed in order.
export async function sessionEvidence(...[value, inputs, files, bundle, active, currentProofs = true]:
  [...Parameters<typeof frozenEvidence>, boolean?]) {
  const { candidate, dependencyInstalls, shared, baselineComparison } = inputs;
  const { checked, proofFiles, readable, current, rules, scripts } = await frozenEvidence(value, inputs, files, bundle, active);
  requireEvidence(receiptDigest(candidate) === receiptDigest(value.integrated!.snapshot)
    && new Set(checked.map(f => f.path)).size === checked.length
    && checked.every(f => f.text === undefined || readable.has(f.path)));
  const proofs = inputs.withArtifacts(candidateProofs(value, candidate, proofFiles, 'verified-file-port-readback', undefined, 2));
  const jointGap = !currentProofs ? jointText().stale
    : bundle?.sources.some(source => source.status !== 'delivered') ? jointText().preview : undefined;
  if (jointGap) for (const rule of rules) {
    const check = proofs.find(p => p.criterionId === rule.criterionId)!;
    check.missing.unshift(jointGap);
    check.retestPaths = [rule.entry];
    check.fingerprint = receiptDigest([check.fingerprint, jointGap, rule.entry]);
  }
  const scope = receiptDigest([2, value.identity, value.id, value.revisionId, value.contract!.digest]);
  const entries: Entry[] = [];
  const docs = new Map<string, Document>();
  const errors = new Map<string, Document>();
  function add(meta: Omit<Entry, 'id' | 'readable'>, text?: string, stderr?: string) {
    const id = text === undefined ? undefined : receiptDigest([scope, meta.kind, meta.path, meta.source, meta.sha256]).slice(0, 24);
    const entry = { ...meta, readable: text !== undefined, id };
    entries.push(entry);
    if (id && text !== undefined) {
      requireEvidence(!docs.has(id));
      docs.set(id, { entry, text });
      if (stderr !== undefined) errors.set(id, { entry, text: stderr });
    }
  }
  for (const { path, size, sha256 } of [...candidate.files, ...bundle?.evidence ?? []]) {
    const source = bundle?.sources.find(row => row.path === path)?.projectId ?? 'candidate';
    add({ kind: 'file', path, source, size, sha256 }, readable.get(path));
  }
  for (const [kind, text] of [['shared', shared], ['diff', JSON.stringify(baselineComparison)]] as const)
    if (text) add({ kind, source: kind, size: Buffer.byteLength(text), sha256: fileDigest(text) }, text);

  const items = sessionReceipts(value, proofs, scripts, dependencyInstalls, add);
  const fingerprint = receiptDigest([scope, candidate.id, entries, proofs, bundle?.sources, dependencyInstalls, inputs.artifactEvidence]);
  const criteria = items.map(row => row.id);
  const standard = evidencePages(entries, docs, criteria, current);
  const diagnostic = evidencePages(entries, errors, criteria, current);
  const valid = () => requireEvidence(current(), 'Evidence authorization expired');
  function render({ request, channel, callId, binding }: Request, issued: Set<string>): Page {
    const { id, op } = request;
    requireEvidence(!!callId && !!binding);
    if (op === 'receipt' ? channel !== 'stdout' && channel !== 'stderr' : channel !== undefined) rejectRead('channel');
    if (channel === 'stderr' && issued.has(id) && docs.get(id)?.entry.kind === 'receipt' && !errors.has(id))
      rejectRead('channel');
    const port = channel === 'stderr' ? diagnostic : standard;
    const fragment = port.render(request, issued, 47 * 1024, 2);
    const doc = (channel === 'stderr' ? errors : docs).get(id);
    const { line, end, offset, next } = fragment;
    const sha256 = channel ? fileDigest(doc!.text) : fragment.sha256;
    const ref = receiptDigest([scope, binding, callId, channel, request, fragment, sha256]).slice(0, 24);
    const message = JSON.stringify({ ...fragment, source: doc?.entry.source ?? 'index', channel, sha256, ref,
      truncated: !!next, next: next && { ...next, op: undefined, channel } });
    if (Buffer.byteLength(message) > 48 * 1024) rejectRead('budget', { min: 0, max: 48 * 1024 });
    const digest = receiptDigest([id, op, channel, line, end, offset, sha256, fragment.entries, fragment.hits, fragment.text]);
    return { page: { request, channel, callId, binding, line, end, offset, sha256, ref, digest }, fragment, message };
  }
  let cache: { key: string; parts: Map<string, Page>; issued: Set<string> } | undefined;
  function replayLog(delivered: SessionPage[]) {
    valid();
    const key = receiptDigest(delivered);
    if (cache?.key === key) return cache;
    const issued = new Set<string>();
    const parts = new Map<string, Page>();
    for (const saved of delivered) {
      const { carried, ...data } = saved;
      const reopened = render(data, carried ? new Set([data.request.id]) : issued);
      requireEvidence(receiptDigest(reopened.page) === receiptDigest(data) && !parts.has(data.ref));
      parts.set(data.ref, { ...reopened, page: saved });
      if (!carried) for (const entry of reopened.fragment.entries ?? []) if (entry.id) issued.add(entry.id);
    }
    return cache = { key, parts, issued };
  }
  function prepare(event: VerifierSessionEvent, delivered: SessionPage[]) {
    const { issued } = replayLog(delivered);
    const { binding, callId, tool } = event;
    requireEvidence(binding.version === 2 && binding.projectId === value.identity && binding.taskId === value.id && binding.candidateId === candidate.id
      && binding.revisionId === (value.revisionId ?? null) && event.phase === 'request'
      && ['verify_list', 'verify_search', 'verify_read', 'verify_receipt'].includes(tool));
    const { channel, ...args } = structuredClone(event.args) as VerifierToolArgs['verify_receipt'];
    const request = JSON.parse(stable({ ...args, op: tool.slice(7) })) as ExploreRequest;
    try {
      const { page, message } = render({ request, callId, binding: receiptDigest(stable(binding)), channel }, issued);
      return { page, message };
    } finally {
      // Recheck before returning a diagnostic, just as for a successful page.
      valid();
    }
  }

  function resolve(args: Submission, pages: SessionPage[], saved = false): DirectSessionSubmission {
    const { parts } = replayLog(pages);
    const citations = args.refs.map((ref): Citation => {
      const result = parts.get(ref.id);
      requireEvidence(result && (saved || !result.page.carried));
      const { page, fragment } = result;
      if (fragment.op === 'list') {
        const seen = new Set([...parts.values()].flatMap(p => p.page.carried && !saved ? [] : p.fragment.entries ?? []));
        requireEvidence(entries.every(e => seen.has(e)) && ref.use === 'evidence'
          && ref.end === undefined && ref.offset === undefined && ref.length === undefined);
        const entry = fragment.entries?.find(e => e.kind === 'file'
          && proofs.find(p => p.criterionId === args.id)?.paths?.includes(e.path!)
          && (ref.line === undefined || entries.indexOf(e) + 1 === ref.line));
        requireEvidence(entry);
        return { use: ref.use, entry, line: entries.indexOf(entry) + 1, offset: 0, quote: entry.path!, index: true };
      }
      requireEvidence(fragment.op === 'read' || fragment.op === 'receipt');
      const doc = docs.get(fragment.id)!;
      requireEvidence(!doc.entry.items || doc.entry.items.includes(args.id), 'Wrong receipt. Read the receipt for this criterion.');
      return { use: ref.use, entry: doc.entry, channel: page.channel, ...locate(fragment, ref) };
    });
    const check = proofs.find(p => p.criterionId === args.id);
    requireEvidence(check, 'Unknown criterion. Check progress.');
    const detail = validateCitations(value, check, args, citations, rules, readable, scripts);
    const basisDigest = receiptDigest([scope, check.fingerprint, { ...args, detail }, citations.map(({ entry, quote, ...location }) =>
      [entry.sha256, entry.source, entry.path, location, fileDigest(quote)])]);
    return { ...args, basisDigest, detail };
  }
  function report(rows: DirectSessionSubmission[], pages: SessionPage[], summary: string, partial = false) {
    const replayed = rows.map(({ basisDigest, ...args }) => {
      const row = resolve(args, pages, true);
      requireEvidence(row.basisDigest === basisDigest && args.detail === row.detail);
      return row;
    });
    const result = sessionVerificationReport(value, proofs, replayed, summary, partial);
    checkJointReport(result, rules, checked, proofs, bundle?.sources ?? [], currentProofs);
    if (jointGap) for (const row of result.rows) {
      if (row.status === 'missing' && rules.some(rule => row.id === rule.criterionId) && !row.detail.startsWith(jointGap))
        row.detail = jointGap + '\n' + row.detail;
    }
    requireEvidence(result.rows.every(row => rows.find(item => item.id === row.id)?.status === row.status),
      'Joint evidence invalid. Check the calls and delivered sources or report missing.');
    valid();
    return result;
  }
  function submit(args: Submission, pages: SessionPage[]) {
    const submission = resolve(args, pages);
    report([submission], pages, args.id, true);
    return submission;
  }
  function reuse(previous: SessionPage[]) {
    const rows: DirectSessionSubmission[] = [];
    const carried = new Map<string, SessionPage>();
    const prior = value.verificationEvidence?.session?.submissions;
    for (const { id } of reusableVerificationRows(value, proofs)) {
      const row = prior?.find(item => item.id === id);
      if (!row) continue;
      const pages = previous.filter(page => row.refs.some(ref => ref.id === page.ref)).map(p => ({ ...p, carried: true as const }));
      try { report([row], pages, id, true); } catch { continue; }
      for (const p of pages) carried.set(p.ref, p);
      rows.push(structuredClone(row));
    }
    valid();
    return { rows, delivered: [...carried.values()] };
  }
  valid();
  return { items, entries, checked, proofs, fingerprint, prepare, submit, report, reuse,
    replay(delivered: SessionPage[]) { replayLog(delivered); } };
}
