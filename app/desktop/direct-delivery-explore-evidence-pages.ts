import { receiptDigest } from '../../src/pipeline/orchestration/direct-delivery.ts';
import { mainLocale } from './i18n.ts';
import copy from './direct-delivery-joint-flow.json' with { type: 'json' };

export type ExploreRequest = {
  op: 'list' | 'search' | 'read' | 'receipt'; id: string; items: string[];
  line?: number; end?: number; offset?: number; query?: string;
};
export type ExploreQuote = { id: string; quote: string };
export type ExploreSeen = { request: ExploreRequest; digest: string; bytes: number; limit: number;
  line?: number; end?: number; offset: number; sha256?: string };
export type ExploreBatch = { data: unknown[]; issued: string[]; seen: ExploreSeen[] };
export type Entry = {
  kind: 'file' | 'shared' | 'diff' | 'receipt'; id?: string; path?: string; size: number; sha256: string;
  readable: boolean; source: string;
  issuer?: { itemId: string; roleId: string; jobId: string; turnId: string; toolCallId: string; status: 'passed' | 'failed' | 'superseded' };
  channels?: { stdout: string; stderr: string }; items?: string[]; entry?: string; stdoutTruncated?: boolean;
};
export type Document = { entry: Entry; text: string; proof?: string; stdout?: string };
type Fragment = { op: ExploreRequest['op']; id: string; items: string[]; offset: number;
  line?: number; end?: number; sha256?: string; text?: string; entries?: Entry[];
  stdoutTruncated?: boolean; next?: ExploreRequest; hits?: { line: number; offset: number }[] };

const bytes = (data: unknown) => Buffer.byteLength(JSON.stringify(data));
const integer = (n: unknown, min: number) => Number.isSafeInteger(n) && Number(n) >= min;
type ReadProblem = keyof typeof copy['en-US']['readErrors'];
type Diagnostic = { field: string; reason: string; action: string; range?: { min: number; max: number } };

// Only known fields and bounds computed from authorized data may be persisted.
// Never interpolate a supplied ID, query, unsupported key or value into feedback.
class ReadError extends Error {
  readonly diagnostic: Diagnostic;
  constructor(diagnostic: Diagnostic) {
    super(diagnostic.reason);
    this.diagnostic = diagnostic;
  }
}

export function evidenceDiagnostic(error: unknown): Diagnostic | undefined {
  return error instanceof ReadError ? error.diagnostic : undefined;
}

export function rejectRead(problem: ReadProblem, range?: Diagnostic['range']): never {
  const field = problem === 'readEnd' ? 'end' : problem === 'index' ? 'id' : problem === 'pair' || problem === 'listOffset' ? 'offset'
    : problem === 'fields' ? 'args' : problem;
  const [message, action] = copy[mainLocale()].readErrors[problem];
  const reason = range ? message + ' [' + range.min + ', ' + range.max + ']' : message;
  throw new ReadError({ field, reason, action, ...(range && { range }) });
}

function requireValid(valid: unknown): asserts valid {
  if (!valid) throw new Error('Invalid evidence request or unseen citation');
}

function cursor(text: string, line: number, field?: 'line' | 'end' | 'readEnd', min = 1) {
  if (!integer(line, min)) {
    requireValid(field);
    if (field === 'readEnd') rejectRead(field, { min, max: Number.MAX_SAFE_INTEGER });
    let max = 1;
    for (let lf = text.indexOf('\n'); lf >= 0; lf = text.indexOf('\n', lf + 1)) max++;
    rejectRead(field, { min, max });
  }
  let start = 0;
  for (let n = 1; n < line; ++n) {
    const lf = text.indexOf('\n', start);
    if (lf < 0) {
      requireValid(field);
      if (field === 'readEnd') return { start, line: n };
      rejectRead(field, { min, max: n });
    }
    start = lf + 1;
  }
  return { start, line };
}

function position(text: string, index: number) {
  let line = 1, offset = 0;
  for (let i = 0; i < index; ++i) {
    if (text[i] === '\n') { line++; offset = 0; }
    else offset++;
  }
  return { line, offset };
}

// Bound the serialized result, including its continuation. Never bisect a UTF-16 pair.
function fit(max: number, limit: number, create: (length: number) => Fragment) {
  let low = max ? 1 : 0, high = max;
  let best: Fragment | undefined;
  while (low <= high) {
    const mid = best || high < max ? Math.floor((low + high) / 2) : high;
    const fragment = create(mid);
    if (bytes(fragment) <= limit) { low = mid + 1; best = fragment; }
    else high = mid - 1;
  }
  if (!best) rejectRead('budget', { min: 0, max: Math.max(0, limit) });
  return best;
}

function part(doc: Document, request: ExploreRequest, limit: number, version?: 2) {
  const { op, id, items, query, line = 1, end, offset = 0 } = request;
  const { text, entry: { sha256, stdoutTruncated } } = doc;
  const { start } = cursor(text, line, 'line');
  const newline = text.indexOf('\n', start);
  const max = (newline < 0 ? text.length : newline) - start;
  if (!integer(offset, 0) || offset > max) rejectRead('offset', { min: 0, max });
  const at = start + offset;
  if (/[\uDC00-\uDFFF]/.test(text[at] ?? '')) rejectRead('pair', { min: 0, max });
  const base = { op, id, items, sha256, stdoutTruncated };
  if (op === 'search') {
    if (typeof query !== 'string' || !query.trim() || query.length > 256 || /[\r\n\0]/.test(query)
      || Buffer.from(query).toString() !== query) rejectRead('query', { min: 1, max: 256 });
    const hits: { line: number; offset: number }[] = [];
    let from = at, row = line, column = offset;
    for (let n = 0; n < 64; n++) {
      const match = text.indexOf(query, from);
      if (match < 0) break;
      const distance = position(text.slice(from, match), match - from);
      row += distance.line - 1;
      column = (distance.line === 1 ? column : 0) + distance.offset;
      hits.push({ line: row, offset: column });
      from = match + query.length;
      column += query.length;
    }
    if (!hits.length) return { ...base, line, offset, hits, text: '' };
    return fit(hits.length, limit, n => {
      const last = hits[n - 1]!;
      const next = n < hits.length || text.indexOf(query, from) >= 0 ?
        { ...request, line: last.line, offset: last.offset + query.length } : undefined;
      return { ...base, ...hits[0]!, end: last.line, hits: hits.slice(0, n), text: query, next };
    });
  }
  let stop = text.length;
  let continuation = request;
  if (end !== undefined) {
    // Keep the original request for the call binding. Only a v2 body read
    // can clip an inclusive end, and next must never point past that end.
    const last = cursor(text, end, version === 2 && op === 'read' ? 'readEnd' : 'end', line);
    if (last.line !== end) continuation = { ...request, end: last.line };
    const lf = text.indexOf('\n', last.start);
    if (lf >= 0) stop = lf;
  }
  return fit(Math.min(limit, stop - at), limit, length => {
    let until = at + length;
    if (/[\uDC00-\uDFFF]/.test(text[until] ?? '')) ++until;
    const chunk = text.slice(at, until);
    const last = position(chunk, chunk.length);
    const lastLine = line + last.line - 1;
    const next = until < stop ? { ...continuation, line: lastLine, offset: last.offset + (lastLine === line ? offset : 0) } : undefined;
    return { ...base, line, end: lastLine, offset, text: chunk, next };
  });
}

export function evidencePages(entries: Entry[], docs: Map<string, Document>, criteria: string[], current: () => boolean) {
  const active = () => { if (!current()) throw new Error('Evidence authorization expired'); };
  function render(request: ExploreRequest, issued: Set<string>, limit: number, version?: 2): Fragment {
    const { op, id, items, offset = 0 } = request;
    const keys = ['op', 'id', 'items', 'offset', ...(op === 'list' ? [] : ['line', op === 'search' ? 'query' : 'end'])];
    if (Object.keys(request).some(key => !keys.includes(key))) rejectRead('fields');
    if (!Array.isArray(items) || items.length > criteria.length || !items.every(item => criteria.includes(item))
      || new Set(items).size !== items.length || op !== 'list' && !items.length) rejectRead('items');
    if (op === 'list') {
      if (id !== 'index') rejectRead('index');
      const max = Math.max(0, entries.length - 1);
      if (!integer(offset, 0) || offset > max) rejectRead('listOffset', { min: 0, max });
      return fit(Math.min(entries.length - offset, Math.ceil(limit / 64)), limit, n => ({
        op, id, items, offset, entries: entries.slice(offset, offset + n),
        next: offset + n < entries.length ? { ...request, offset: offset + n } : undefined,
      }));
    }
    const doc = docs.get(id);
    if (!doc || !issued.has(id) || (doc.entry.kind === 'receipt' ? op !== 'receipt' : op !== 'read' && op !== 'search'))
      rejectRead('id');
    if (doc.entry.kind === 'receipt' && !items.every(item => doc.entry.items!.includes(item))) rejectRead('items');
    return part(doc, request, limit, version);
  }

  function take(requests: ExploreRequest[], issued: string[], budget: number): ExploreBatch {
    active();
    requireValid(integer(budget, 2) && Array.isArray(requests) && requests.length && requests.length <= 128);
    const prior = new Set(issued);
    const result: ExploreBatch = { data: [], issued: [], seen: [] };
    let left = budget - 2;
    for (const [index, request] of requests.entries()) {
      const limit = Math.floor((left - (index ? 1 : 0)) / (requests.length - index));
      let fragment: Fragment;
      try {
        fragment = render(request, prior, limit);
        requireValid(bytes(fragment) <= limit);
      } catch {
        const error = { error: 'Invalid request or insufficient space' };
        requireValid(bytes(error) <= limit);
        result.data.push(error);
        left -= bytes(error) + (index ? 1 : 0);
        continue;
      }
      const size = bytes(fragment);
      left -= size + (index ? 1 : 0);
      result.data.push(fragment);
      for (const entry of fragment.entries ?? []) if (entry.id) result.issued.push(entry.id);
      const { line, end, offset, sha256 } = fragment;
      result.seen.push({ request: structuredClone(request), bytes: size, limit, digest: receiptDigest([request, fragment]),
        line, end, offset, sha256 });
    }
    active();
    return result;
  }

  let cache: { key: string; parts: Fragment[] } | undefined;
  function replay(seen: ExploreSeen[]) {
    active();
    const key = receiptDigest(seen);
    if (cache?.key === key) return cache.parts;
    const issued = new Set<string>();
    const parts = seen.map(({ request, limit, bytes: size, digest, sha256, line, end, offset }) => {
      requireValid(integer(limit, 1));
      const fragment = render(request, issued, limit);
      requireValid(bytes(fragment) === size && receiptDigest([request, fragment]) === digest);
      requireValid(fragment.sha256 === sha256 && fragment.line === line && fragment.end === end && fragment.offset === offset);
      for (const entry of fragment.entries ?? []) if (entry.id) issued.add(entry.id);
      return fragment;
    });
    cache = { key, parts };
    return parts;
  }

  function find(parts: Fragment[], { id, quote }: ExploreQuote) {
    requireValid(typeof quote === 'string' && quote.trim() && quote.length <= 512);
    const pages = parts.filter(row => row.id === id && row.op !== 'search');
    if (id === 'index') {
      const views = new Set(pages.flatMap(row => row.entries ?? []));
      requireValid(entries.every(entry => views.has(entry)));
      const offset = entries.findIndex(entry => entry.kind === 'file' && entry.path === quote);
      requireValid(offset >= 0);
      return { id, quote, line: offset + 1, offset: 0 };
    }
    for (const part of pages) {
      const index = part.text?.indexOf(quote) ?? -1;
      if (index < 0) continue;
      const pos = position(part.text!, index);
      return { id, quote, line: part.line! + pos.line - 1, offset: pos.offset + (pos.line === 1 ? part.offset : 0) };
    }
    throw new Error('Quote outside supplied fragments');
  }

  function extract(seen: ExploreSeen[], { id, line, offset, length }: { id: string; line: number; offset: number; length: number }) {
    requireValid(integer(line, 1) && integer(offset, 0) && integer(length, 1) && length <= 512);
    const text = docs.get(id)?.text;
    const at = text !== undefined ? cursor(text, line).start + offset : 0;
    const quote = id === 'index' ? entries[line - 1]?.path : text?.slice(at, at + length);
    requireValid(quote && quote.length === length);
    const match = find(replay(seen), { id, quote });
    requireValid(match.line === line && match.offset === offset);
    return { id, quote };
  }

  return { take, extract, page: (budget: number) => take([{ op: 'list', id: 'index', items: [] }], [], budget),
    replay, find, render, locate: (seen: ExploreSeen[], quote: ExploreQuote) => find(replay(seen), quote) };
}
