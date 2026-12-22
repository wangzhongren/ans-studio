import type { DirectDelivery, DirectJointDeclaration } from '../../src/model/direct-delivery.ts';
import type { VerifierReference } from '../../src/model/runtime.ts';
import type { DirectCriterionProof } from '../../src/pipeline/orchestration/direct-delivery.ts';
import type { Document, Entry, ExploreRequest } from './direct-delivery-explore-evidence-pages.ts';

type Use = VerifierReference['use'];
type Channel = 'stdout' | 'stderr';
type Selection = {
  entry: Entry; use: Use; module?: string; channel?: Channel;
  line?: number; end?: number; offset?: number;
};
type Excerpt<Next> = {
  id: string; ref: string; use: Use; module?: string; path?: string; source: string; sha256: string;
  line: number; end: number; offset: number; text: string; channel?: Channel;
  originalTruncated?: boolean; omitted: boolean; next?: Next;
};
type Item = { id: string; behavior: boolean; channel?: string; missing: string[] };
const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const maxBytes = 40 * 1024;

// Every locator is resolved through an already authorized in-memory document.
// Worker prose and ranges never become the text of an excerpt.
export function evidencePackage<Page, Next = ExploreRequest>(value: DirectDelivery, item: Item, check: DirectCriterionProof,
  joint: DirectJointDeclaration | undefined, saved: number, entries: Entry[], docs: Map<string, Document>,
  errors: Map<string, Document>, scripts: Set<string>,
  render: (part: Selection, limit: number, index: number) => { page: Page; excerpt: Excerpt<Next> },
  team?: { id: string; duty: string; criterionIds: readonly string[] }) {
  const id = item.id;
  const criteria = value.contract!.value.acceptance;
  const criterion = criteria.find(row => row.id === id)!;
  const hints = check.hints ?? [];
  const gaps = new Set(hints.flatMap(hint => hint.gaps ?? []));
  const files = entries.filter(entry => entry.kind === 'file');
  const receipts = entries.filter(entry => entry.kind === 'receipt');
  const byPath = new Map(files.map(entry => [entry.path!, entry]));
  const plans: Selection[] = [];
  const locations = hints.flatMap(row => row.files);
  const results = hints.flatMap(row => row.runs);
  if (!locations.length) gaps.add('file');
  function file(path: string, use: Use, module?: string, fallback?: number) {
    const entry = byPath.get(path);
    if (!entry?.id) { gaps.add('unreadable'); return; }
    const hint = locations.find(row => row.path === path && row.use === use && (!row.module || row.module === module));
    const line = hint?.line ?? fallback;
    const end = hint?.end ?? fallback;
    if (line !== undefined && (line < 1 || line > end! || end! > docs.get(entry.id)!.text.split('\n').length)) {
      gaps.add('range');
      plans.push({ entry, use, module });
    } else plans.push({ entry, use, module, line, end });
  }
  const runs = check.proofs.flatMap(proof => proof.execution ? [{ proofId: proof.id, ...proof.execution }] : []);
  const matches = runs.filter(run => results.some(result => result.proofId === run.proofId
    && (!item.channel || result.channel === item.channel)));
  if (runs.length && !matches.length) gaps.add('run');
  if (matches.length > 1 || !matches.length && runs.length > 1) gaps.add('ambiguous');
  const selected = matches.length ? matches : runs;
  function output(module?: string) {
    for (const run of selected) {
      const entry = receipts.find(e => e.sha256 === run.receiptDigest && e.entry === run.entry && (!check.receiptRule || e.issuer?.jobId === run.jobId));
      if (!entry?.id) continue;
      const stdout = docs.get(entry.id)!.text;
      const stderr = errors.get(entry.id)!.text;
      const hint = results.find(row => row.proofId === run.proofId && (!item.channel || row.channel === item.channel)
        && (!module || row.text.includes(module)));
      const channel = hint?.channel ?? (item.channel || stdout.trim() && !run.derived ? 'stdout' : 'stderr');
      const text = channel === 'stdout' ? stdout : stderr;
      const needle = hint?.text ?? module;
      const at = needle && text.indexOf(needle);
      let line: number | undefined;
      let offset: number | undefined;
      if (typeof at === 'number' && at >= 0) {
        line = text.slice(0, at).split('\n').length;
        // On long lines position the window at the measured value.
        const column = at - text.lastIndexOf('\n', at - 1) - 1;
        if (column > 256) offset = column;
      }
      if (text.trim()) plans.push({ entry, use: 'result', module, channel, line,
        end: line && line + needle!.split('\n').length - 1, offset });
      else gaps.add('output');
    }
  }
  if (joint) {
    for (const { path } of joint.modules) {
      file(path, 'implementation', path);
      for (const use of ['call', 'assertion'] as const) {
        const hint = locations.find(row => row.use === use && row.module === path);
        const script = hint?.path ?? joint.entry;
        const source = docs.get(byPath.get(script)?.id ?? '')?.text ?? '';
        const name = path.split('/').at(-1)!.replace(/\.[^.]+$/, '');
        const at = source.split('\n').findIndex(row => use === 'call'
          ? row.includes(name + '.') && row.includes('(') : /\b(?:assert|expect|verify|should)/.test(row));
        file(script, use, path, at < 0 ? undefined : at + 1);
      }
      output(path);
    }
  } else if (item.behavior) {
    const implementation = locations.filter(row => row.use === 'implementation' && !scripts.has(row.path));
    const targets = implementation.length ? implementation.map(row => row.path)
      : files.filter(row => !scripts.has(row.path!) && (!check.receiptRule || check.paths?.includes(row.path!))).map(row => row.path!);
    for (const path of new Set(targets)) file(path, 'implementation');
    const scriptsInScope = selected.length ? selected.map(run => run.entry)
      : files.flatMap(entry => scripts.has(entry.path!) ? [entry.path!] : []);
    for (const path of new Set(scriptsInScope)) {
      if (locations.some(row => row.path === path && row.use === 'call')) file(path, 'call');
      file(path, 'assertion');
    }
    if (check.receiptRule) for (const { path, use } of locations)
      if ((use === 'assertion' || use === 'call') && !scriptsInScope.includes(path)) file(path, use);
    output();
  } else {
    for (const { path } of files) file(path!, locations.find(row => row.path === path)?.use ?? 'evidence');
  }
  for (const entry of receipts) if (entry.source !== 'execution' && entry.id)
    plans.push({ entry, use: 'evidence', channel: 'stdout' });

  const pages: Page[] = [];
  const excerpts: Excerpt<Next>[] = [];
  const refs: VerifierReference[] = [];
  const details = entries.find(row => row.kind === 'shared' && row.source === 'criterion');
  const packet = {
    id, criterion: details ? { ...criterion, paths: undefined } : criterion,
    ...(details && { details: { source: details.source, id: details.id, size: details.size } }),
    progress: { saved, total: team?.criterionIds.length ?? criteria.length }, index: 'index',
    ...(team && { team: { id: team.id, duty: team.duty } }),
    conditions: { behavioral: item.behavior, channel: item.channel, joint: details ? undefined : joint, missing: details && item.missing.length ? ['details'] : item.missing },
    hints: hints.map(row => row.detail), gaps: [...gaps], omitted: !!details,
    files: files.map(({ path, size, sha256, source, readable }) => ({ path, size, sha256, source, readable })),
    runs, excerpts, refs,
    ...(check.receiptRule && { observations: [...check.observations ?? []] }),
  };
  // Keep headroom for the host's own prompt or tool envelope. Requirements
  // stay whole. Trim optional summaries before cutting into source material.
  for (const rows of [packet.hints, packet.files, packet.runs, ...packet.observations ? [packet.observations] : []]) {
    if (size(packet) <= maxBytes / 3) break;
    if (rows.length) { rows.length = 0; packet.omitted = true; }
  }
  if (size(packet) > maxBytes) throw new Error('Criterion exceeds evidence package budget.');
  // Give each purpose a first slot before sending additional files.
  if (!joint) {
    const first = new Set<Use>();
    const extra = plans.splice(0);
    for (const plan of extra) if (!first.has(plan.use)) { plans.push(plan); first.add(plan.use); }
    plans.push(...extra.filter(plan => !plans.includes(plan)));
  }
  for (const [index, plan] of plans.entries()) {
    const remaining = maxBytes - size(packet);
    if (remaining < 1024) { packet.omitted = true; break; }
    const limit = Math.max(640, Math.floor(remaining / (plans.length - index)) - 360);
    const { page, excerpt } = render(plan, limit, index);
    if (!excerpt.text.trim()) { packet.omitted = true; continue; }
    excerpts.push(excerpt);
    refs.push({ id: excerpt.ref, use: plan.use });
    if (size(packet) > maxBytes) {
      excerpts.pop();
      refs.pop();
      packet.omitted = true;
      continue;
    }
    if (excerpt.omitted) packet.omitted = true;
    pages.push(page);
  }
  return { packet, pages };
}
