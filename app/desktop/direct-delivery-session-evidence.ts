import type { DirectSessionSubmission } from '../../src/model/direct-delivery.ts';
import type { VerifierReference, VerifierReviewEvent, VerifierReviewToolArgs, VerifierSessionBinding,
  VerifierSessionEvent, VerifierToolArgs } from '../../src/model/runtime.ts';
import { receiptDigest, reusableVerificationRows, sessionVerificationReport } from '../../src/pipeline/orchestration/direct-delivery.ts';
import { frozenEvidence } from './direct-delivery-explore-evidence.ts';
import { evidencePackage } from './direct-delivery-evidence-package.ts';
import { evidencePages, rejectRead, type Entry, type ExploreRequest, type Document } from './direct-delivery-explore-evidence-pages.ts';
import { fileDigest, portableFilePath, stable } from './direct-delivery-file-store.ts';
import { checkJointReport, jointText } from './direct-delivery-joint-flow.ts';
import { citationPaths, sessionReceipts, validateCitations, type Citation } from './direct-delivery-session-receipts.ts';
import { candidateProofs } from './direct-delivery-verification.ts';

export { evidenceDiagnostic } from './direct-delivery-explore-evidence-pages.ts';

type Channel = VerifierToolArgs['verify_receipt']['channel'];
type Request = { request: ExploreRequest; channel?: Channel; callId: string; binding: string;
  excerpt?: { use: VerifierReference['use']; limit: number; module?: string } };
export type SessionPage = Request & {
  ref: string; digest: string; line?: number; end?: number; offset: number; sha256?: string;
  carried?: true;
};
export type SessionEvidence = Awaited<ReturnType<typeof sessionEvidence>>;
type Fragment = ReturnType<ReturnType<typeof evidencePages>['render']>;
type Page = { page: SessionPage; fragment: Fragment; message: string };
type Submission = VerifierToolArgs['verify_submit'];

// Labels are untrusted index data. Never copy a source, path or free-form
// receipt description into a rejection. Clip by code point, keeping the suffix.
function shortName(path?: string) {
  if (typeof path !== 'string' || !portableFilePath(path) || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(path)) return;
  const name = path.slice(path.lastIndexOf('/') + 1);
  const points = Array.from(name);
  if (points.length <= 48) return name;
  return points.slice(0, 35).join('') + '…' + points.slice(-12).join('');
}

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
  const version = value.verificationVersion ?? 2;
  const proofs = inputs.withArtifacts(candidateProofs(value, candidate, proofFiles, 'verified-file-port-readback', undefined, version));
  const jointGap = !currentProofs ? jointText().stale
    : bundle?.sources.some(source => source.status !== 'delivered') ? jointText().preview : undefined;
  if (jointGap) for (const rule of rules) {
    const check = proofs.find(p => p.criterionId === rule.criterionId)!;
    check.missing.unshift(jointGap);
    check.retestPaths = [rule.entry];
    check.fingerprint = receiptDigest([check.fingerprint, jointGap, rule.entry]);
  }
  const scope = receiptDigest([version, value.identity, value.id, value.revisionId, value.contract!.digest]);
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
  const scoped = new Map<string, Entry[]>();
  function forItem(ids: string[]) {
    if (version !== 3) return entries;
    if (!Array.isArray(ids) || ids.length !== 1 || !criteria.includes(ids[0])) rejectRead('items');
    const id = ids[0];
    if (!scoped.has(id)) {
      const check = proofs.find(p => p.criterionId === id)!;
      const paths = citationPaths(value, check, rules.find(rule => rule.criterionId === id), readable);
      scoped.set(id, entries.flatMap(entry => {
        if (entry.kind === 'receipt') return entry.items?.includes(id) ? [{ ...entry, items: [id] }] : [];
        return entry.path && paths.has(entry.path) ? [entry] : [];
      }));
    }
    return scoped.get(id)!;
  }
  function render({ request, channel, callId, binding, excerpt }: Request, issued: Set<string>): Page {
    const { id, op } = request;
    const allowed = forItem(request.items);
    if (version === 3 && op !== 'list' && !allowed.some(entry => entry.id === id)) rejectRead('id');
    if (excerpt) requireEvidence(version === 3 && (op === 'read' || op === 'receipt')
      && Number.isSafeInteger(excerpt.limit) && excerpt.limit > 0 && excerpt.limit <= 40 * 1024);
    requireEvidence(!!callId && !!binding);
    if (op === 'receipt' ? channel !== 'stdout' && channel !== 'stderr' : channel !== undefined) rejectRead('channel');
    if (channel === 'stderr' && issued.has(id) && docs.get(id)?.entry.kind === 'receipt' && !errors.has(id))
      rejectRead('channel');
    const port = version === 3 ? evidencePages(allowed, channel === 'stderr' ? errors : docs, request.items, current)
      : channel === 'stderr' ? diagnostic : standard;
    const fragment = port.render(request, issued, excerpt?.limit ?? 47 * 1024, 2);
    const doc = (channel === 'stderr' ? errors : docs).get(id);
    const { line, end, offset, next } = fragment;
    const sha256 = channel ? fileDigest(doc!.text) : fragment.sha256;
    const ref = receiptDigest([scope, binding, callId, channel, request, fragment, sha256, ...excerpt ? [excerpt] : []]).slice(0, 24);
    const message = JSON.stringify({ ...fragment, source: doc?.entry.source ?? 'index', channel, sha256, ref,
      truncated: !!next, next: next && { ...next, op: undefined, channel },
      ...(version === 3 && channel ? { originalTruncated: false } : {}) });
    if (Buffer.byteLength(message) > 48 * 1024) rejectRead('budget', { min: 0, max: 48 * 1024 });
    const digest = receiptDigest([id, op, channel, line, end, offset, sha256, fragment.entries, fragment.hits, fragment.text]);
    return { page: { request, channel, callId, binding, line, end, offset, sha256, ref, digest, ...(excerpt && { excerpt }) }, fragment, message };
  }
  function matches(binding: VerifierSessionBinding) {
    return binding.version === version && binding.projectId === value.identity && binding.taskId === value.id
      && binding.candidateId === candidate.id && binding.revisionId === (value.revisionId ?? null);
  }
  function packageFor(id: string, binding: VerifierSessionBinding, saved: number) {
    valid();
    requireEvidence(version === 3 && matches(binding) && !!binding.jobId && [1, 2].includes(binding.attempt)
      && Number.isSafeInteger(saved) && saved >= 0 && saved < items.length);
    const allowed = forItem([id]);
    const result = evidencePackage(value, items.find(row => row.id === id)!, proofs.find(row => row.criterionId === id)!,
      rules.find(rule => rule.criterionId === id), saved, allowed, docs, errors, scripts,
      ({ entry, use, module, channel, line, end, offset }, limit, index) => {
        const request: ExploreRequest = { op: channel ? 'receipt' : 'read', items: [id], id: entry.id!, line, end, offset };
        const { page, fragment } = render({ request, channel, callId: 'package-' + index,
          binding: receiptDigest(stable(binding)), excerpt: { use, limit, module } }, new Set([request.id]));
        const text = fragment.text!;
        return { page, excerpt: { id: request.id, ref: page.ref, use, module, path: entry.path ?? entry.entry,
          source: entry.source, sha256: page.sha256!, channel, originalTruncated: channel && false,
          line: page.line!, end: page.end!, offset: page.offset, text,
          omitted: page.line !== 1 || !!offset || text.length !== (channel === 'stderr' ? errors : docs).get(request.id)!.text.length,
          next: fragment.next } };
      });
    valid();
    return result;
  }
  let cache: { key: string; parts: Map<string, Page>; issued: Map<string, Set<string>> } | undefined;
  const grantKey = (request: ExploreRequest, binding: string) => version === 3 ? stable([binding, request.items]) : '';
  function replayLog(delivered: SessionPage[]) {
    valid();
    const key = receiptDigest(delivered);
    if (cache?.key === key) return cache;
    const issued = new Map<string, Set<string>>();
    const parts = new Map<string, Page>();
    for (const saved of delivered) {
      const { carried, ...data } = saved;
      const key = grantKey(data.request, data.binding);
      const grants = issued.get(key) ?? new Set<string>();
      const reopened = render(data, carried || data.excerpt ? new Set([data.request.id]) : grants);
      requireEvidence(receiptDigest(reopened.page) === receiptDigest(data) && !parts.has(data.ref));
      parts.set(data.ref, { ...reopened, page: saved });
      if (!carried) {
        if (data.excerpt) grants.add(data.request.id);
        for (const entry of reopened.fragment.entries ?? []) if (entry.id) grants.add(entry.id);
        issued.set(key, grants);
      }
    }
    return cache = { key, parts, issued };
  }
  function prepare(event: VerifierSessionEvent | VerifierReviewEvent, delivered: SessionPage[]) {
    const { issued } = replayLog(delivered);
    requireEvidence(event.phase === 'request');
    const { binding, callId, tool } = event;
    requireEvidence(matches(binding)
      && ['verify_list', 'verify_search', 'verify_read', 'verify_receipt'].includes(tool));
    const { channel, ...args } = structuredClone(event.args) as VerifierToolArgs['verify_receipt'];
    const request = JSON.parse(stable({ ...args, op: tool.slice(7) })) as ExploreRequest;
    try {
      const digest = receiptDigest(stable(binding));
      const grants = issued.get(grantKey(request, digest)) ?? new Set<string>();
      const { page, message } = render({ request, callId, binding: digest, channel }, grants);
      return { page, message };
    } finally {
      // Recheck before returning a diagnostic, just as for a successful page.
      valid();
    }
  }

  // The rejected ID never participates in selection. Reuse the same grants
  // as render(), excluding carried pages and unacknowledged list responses.
  function suggestions(tool: 'verify_read' | 'verify_search' | 'verify_receipt', delivered: SessionPage[], item?: string,
    binding?: VerifierSessionBinding) {
    const grants = replayLog(delivered).issued;
    const issued = grants.get(version === 3 ? stable([binding && receiptDigest(stable(binding)), [item]]) : '') ?? new Set<string>();
    const choices = [];
    for (const receipts of [tool === 'verify_receipt', tool !== 'verify_receipt']) {
      for (const id of issued) {
        const entry = docs.get(id)?.entry;
        if (!entry?.readable || entry.id !== id || (entry.kind === 'receipt') !== receipts) continue;
        const { kind } = entry;
        if (kind === 'receipt') {
          const channels = ['stdout'];
          if (errors.has(id)) channels.push('stderr');
          choices.push({ id, kind, name: shortName(entry.entry), tools: ['verify_receipt'], channels,
            items: version === 3 ? [item!] : criteria.filter(item => entry.items?.includes(item)).slice(0, 8) });
        } else {
          choices.push({ id, kind, name: shortName(entry.path), tools: ['verify_read', 'verify_search'] });
        }
        if (choices.length === 8) return choices;
      }
    }
    return choices;
  }

  function resolve(args: Submission, pages: SessionPage[], saved = false, jointQuotes?: Map<string, string>): DirectSessionSubmission {
    const { parts } = replayLog(pages);
    const citations = args.refs.map((ref): Citation => {
      const result = parts.get(ref.id);
      requireEvidence(result && (saved || !result.page.carried));
      const { page, fragment } = result;
      requireEvidence(version !== 3 || fragment.items.length === 1 && fragment.items[0] === args.id
        && (!page.excerpt || page.excerpt.use === ref.use));
      if (fragment.op === 'list') {
        const inventory = forItem([args.id]);
        const seen = new Set([...parts.values()].flatMap(p => p.page.carried && !saved
          || version === 3 && p.page.binding !== page.binding ? [] : p.fragment.entries ?? []));
        requireEvidence(inventory.every(e => seen.has(e)) && ref.use === 'evidence'
          && ref.end === undefined && ref.offset === undefined && ref.length === undefined);
        const entry = fragment.entries?.find(e => e.kind === 'file'
          && proofs.find(p => p.criterionId === args.id)?.paths?.includes(e.path!)
          && (ref.line === undefined || inventory.indexOf(e) + 1 === ref.line));
        requireEvidence(entry);
        return { use: ref.use, entry, line: inventory.indexOf(entry) + 1, offset: 0, quote: entry.path!, index: true };
      }
      requireEvidence(fragment.op === 'read' || fragment.op === 'receipt');
      const doc = docs.get(fragment.id)!;
      requireEvidence(!doc.entry.items || doc.entry.items.includes(args.id), 'Wrong receipt. Read the receipt for this criterion.');
      return { use: ref.use, entry: doc.entry, channel: page.channel, ...locate(fragment, ref) };
    });
    const check = proofs.find(p => p.criterionId === args.id);
    requireEvidence(check, 'Unknown criterion. Check progress.');
    const verified = validateCitations(value, check, args, citations, rules, readable, scripts);
    // Keep the verifier's explanation in v3. Rebuild joint quotes from the
    // authenticated pages for the original joint check on every replay.
    const detail = version === 3 ? args.detail : verified;
    if (version === 3 && check.joint && args.status === 'pass') jointQuotes?.set(args.id, verified);
    const basisDigest = receiptDigest([scope, check.fingerprint, { ...args, detail }, citations.map(({ entry, quote, ...location }) =>
      [entry.sha256, entry.source, entry.path, location, fileDigest(quote)])]);
    return { ...args, basisDigest, detail };
  }
  function report(rows: DirectSessionSubmission[], pages: SessionPage[], summary: string, partial = false) {
    const jointQuotes = new Map<string, string>();
    const replayed = rows.map(({ basisDigest, ...args }) => {
      const row = resolve(args, pages, true, jointQuotes);
      requireEvidence(row.basisDigest === basisDigest && args.detail === row.detail);
      return row;
    });
    const result = sessionVerificationReport(value, proofs, replayed, summary, partial);
    const reviewed = jointQuotes.size ? structuredClone(result) : result;
    for (const row of reviewed.rows) row.detail = jointQuotes.get(row.id) ?? row.detail;
    checkJointReport(reviewed, rules, checked, proofs, bundle?.sources ?? [], currentProofs);
    if (jointGap) for (const row of result.rows) {
      if (row.status === 'missing' && rules.some(rule => row.id === rule.criterionId) && !row.detail.startsWith(jointGap))
        row.detail = jointGap + '\n' + row.detail;
    }
    requireEvidence(reviewed.rows.every(row => rows.find(item => item.id === row.id)?.status === row.status),
      'Joint evidence invalid. Check the calls and delivered sources or report missing.');
    valid();
    return result;
  }
  function submit(args: Submission, pages: SessionPage[]) {
    const submission = resolve(args, pages);
    report([submission], pages, args.id, true);
    return submission;
  }
  function blocked(args: VerifierReviewToolArgs['verify_submit'], pages: SessionPage[]) {
    requireEvidence(version === 3 && args.status === 'blocked' && args.detail.trim() && !args.repairPaths?.length);
    // Validate optional citations without creating a formal row.
    resolve({ ...args, status: 'missing' }, pages);
    valid();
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
  return { items, entries, checked, proofs, fingerprint, packageFor, prepare, suggestions, submit, blocked, report, reuse,
    replay(delivered: SessionPage[]) { replayLog(delivered); } };
}
