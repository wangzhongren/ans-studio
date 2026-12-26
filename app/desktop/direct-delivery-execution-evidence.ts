import type { DirectDelivery, DirectExecutionRange, DirectVerification } from '../../src/model/direct-delivery.ts';
import { receiptDigest } from '../../src/pipeline/orchestration/direct-delivery.ts';
import { fileDigest } from './direct-delivery-file-store.ts';
import type { SessionEvidence } from './direct-delivery-session-evidence.ts';
import { citationPaths, validateCitations, type Citation } from './direct-delivery-session-receipts.ts';
import type { Entry } from './direct-delivery-explore-evidence-pages.ts';
import { checkExecutionOutputs } from './direct-delivery-verification.ts';

type Range = DirectExecutionRange;
export type Fragment = {
  range: Range;
  entry: Entry;
  text: string;
  offset: number;
  partial: boolean;
};
type Location = Pick<Range, 'criterionId' | 'path' | 'use' | 'proofId' | 'channel'>;
const chunk = 3072;

// Keep line numbering and original CRs. Split very long lines at Unicode
// boundaries. Only a completely reassembled line can be used as a citation.
function* portions(source: string) {
  const lines = source.split('\n');
  for (let start = 0; start < lines.length;) {
    let text = lines[start]!;
    if (text.length > chunk) {
      for (let offset = 0; offset < text.length;) {
        let stop = Math.min(offset + chunk, text.length);
        if (stop < text.length && /[\uD800-\uDBFF]/.test(text.charAt(stop - 1))
          && /[\uDC00-\uDFFF]/.test(text.charAt(stop))) stop--;
        yield { line: start + 1, end: start + 1, text: text.slice(offset, stop), offset, partial: true };
        offset = stop;
      }
      start++;
      continue;
    }
    let end = start + 1;
    while (end < lines.length && end - start < 64 && text.length + lines[end]!.length + 1 <= chunk)
      text += '\n' + lines[end++]!;
    if (text.trim()) yield { line: start + 1, end, text, offset: 0, partial: false };
    start = end;
  }
}

export function executionSources(value: DirectDelivery, evidence: SessionEvidence) {
  const { scripts, readable, docs, errors } = evidence.executionInputs();
  const files = new Map(evidence.entries.flatMap(entry => {
    if (entry.kind === 'file' && entry.path && entry.readable) return [[entry.path, entry] as const];
    return [];
  }));
  const receipts = evidence.entries.filter(entry => entry.kind === 'receipt' && entry.source === 'execution');
  let serial = 0;
  function* parts(location: Location, entry: Entry, source: string): Generator<Fragment> {
    for (const { line, end, text, offset, partial } of portions(source)) {
      const range: Range = { id: 'r' + ++serial, ...location, line, end, sha256: fileDigest(text) };
      yield { range, entry, text, offset, partial };
    }
  }

  function* fragments(index: number) {
    const check = evidence.proofs[index]!;
    const criterionId = check.criterionId;
    const behavior = evidence.items[index]!.behavior;
    for (const path of citationPaths(value, check, undefined, readable)) {
      const entry = files.get(path);
      const source = readable.get(path);
      if (!entry || !source) continue;
      const location: Location = { criterionId, path, use: 'implementation' };
      if (behavior && scripts.has(path)) location.use = 'assertion';
      if (!behavior) {
        const proofId = receiptDigest([value.integrated!.snapshot.id, criterionId, path, entry.sha256]);
        if (check.proofs.some(proof => proof.id === proofId)) location.proofId = proofId;
        else location.use = 'evidence';
      }
      yield* parts(location, entry, source);
    }
    if (!behavior) return;
    for (const { id, execution } of check.proofs) {
      if (!execution || execution.status !== 'passed') continue;
      const entry = receipts.find(row => row.sha256 === execution.receiptDigest && row.entry === execution.entry
        && row.issuer?.jobId === execution.jobId && row.items?.includes(criterionId));
      if (!entry?.id) throw new Error('Missing original execution receipt');
      for (const [channel, documents] of [['stdout', docs], ['stderr', errors]] as const) {
        const text = documents.get(entry.id)?.text;
        if (text === undefined || fileDigest(text) !== entry.channels?.[channel]) throw new Error('Stale execution output');
        yield* parts({ criterionId, path: execution.entry, use: 'result', channel, proofId: id }, entry, text);
      }
    }
  }

  function verify(row: DirectVerification['rows'][number], selected: Fragment[]) {
    const check = evidence.proofs.find(item => item.criterionId === row.id)!;
    const behavior = evidence.items.find(item => item.id === row.id)!.behavior;
    const cites: Citation[] = [];
    const complete = new Set<string>();
    for (const part of selected) {
      const { entry, range: { use, channel, line } } = part;
      if (part.partial) {
        const group = selected.filter(row => row.entry === entry && row.range.channel === channel
          && row.range.use === use && row.range.line === line).sort((a, b) => a.offset - b.offset);
        if (part !== group[0]) continue;
        let quote = '';
        for (const fragment of group) {
          if (fragment.offset !== quote.length) throw new Error('Incomplete line');
          quote += fragment.text;
        }
        const original = (channel === 'stderr' ? errors : docs).get(entry.id!)!.text;
        if (quote !== original.split('\n')[line - 1]) throw new Error('Incomplete line');
        cites.push({ use, entry, channel, line, offset: 0, quote });
      } else cites.push({ use, entry, channel, line, offset: 0, quote: part.text });
      if (entry.path) complete.add(entry.path);
    }
    if (row.repairPaths?.some(path => !complete.has(path))) throw new Error('Cite the repair location');
    if (row.status === 'pass') {
      if (!behavior) {
        const locations = cites.filter(cite => cite.use === 'implementation');
        const rule = value.contract!.value.acceptance.find(rule => rule.id === row.id)!;
        const paths = new Set(locations.map(cite => cite.entry.path));
        if (!locations.length || locations.some(cite => !cite.entry.path || !check.paths?.includes(cite.entry.path))
          || rule.paths?.some(path => !path.endsWith('/') && !paths.has(path))
          || check.paths?.some(path => rule.behavior.includes(path) && !paths.has(path)))
          throw new Error('Cite each requested implementation file');
      }
      checkExecutionOutputs(value, check, selected.map(part => part.range));
    }
    validateCitations(value, check, { ...row, refs: selected.map(({ range }) => range) }, cites, [], readable, scripts);
  }
  return { fragments, verify };
}

// Explicit positions resolve to exactly one sent source. An ID never grants
// access to a different path, output channel, criterion or unseen suffix.
export function locateExecution(sent: Map<string, Fragment>, criterionId: string, ref: unknown) {
  const invalid = (): never => { throw new Error('Cite an unambiguous range already sent for this item'); };
  if (typeof ref === 'string') {
    const part = sent.get(ref);
    if (part?.range.criterionId !== criterionId) return invalid();
    return part;
  }
  if (!ref || typeof ref !== 'object' || Array.isArray(ref)
    || Object.keys(ref).some(key => !['path','use','line','end','channel','proofId','id'].includes(key))) return invalid();
  const { path, line, end, use, channel, proofId, id } = ref as Range;
  if (!Number.isSafeInteger(line) || !Number.isSafeInteger(end) || end < line
    || !['implementation','assertion','call','result','evidence'].includes(use)
    || (use === 'result') !== (channel !== undefined)) return invalid();
  const matches = [...sent.values()].filter(({ range, partial }) => !partial && range.criterionId === criterionId
    && !range.id.includes('.') && (id === undefined || id === range.id) && range.path === path
    && range.channel === channel && (proofId === undefined || proofId === range.proofId)
    && line >= range.line && end <= range.end);
  if (matches.length !== 1) return invalid();
  const part = matches[0]!;
  const original = part.range;
  if (original.use === use && line === original.line && end === original.end) return part;
  const text = part.text.split('\n').slice(line - original.line, end - original.line + 1).join('\n');
  if (!text.trim()) return invalid();
  const range = { ...original, id: [original.id, use, line, end].join('.'), use, line, end, sha256: fileDigest(text) };
  return { ...part, range, text };
}
