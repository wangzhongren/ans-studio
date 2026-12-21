import type { DirectDelivery, DirectCandidateEvidence, DirectFileSnapshot, DirectVerification } from '../../src/model/direct-delivery.ts';
import type { ProjectDependencyReceipt } from '../../src/model/runtime.ts';
import { receiptDigest } from '../../src/pipeline/orchestration/direct-delivery.ts';
import { fileDigest, portableFilePath } from './direct-delivery-file-store.ts';
import type { createDirectFilePort } from './direct-delivery-files.ts';
import { approvedJoint, checkJointReport } from './direct-delivery-joint-flow.ts';
import type { JointBundle } from './direct-delivery-joint-source-workspace.ts';
import { candidateProofs, entryProof } from './direct-delivery-verification.ts';
import { evidencePages, type Document, type Entry, type ExploreQuote, type ExploreSeen } from './direct-delivery-explore-evidence-pages.ts';
import messages from './direct-delivery-explore-host.json' with { type: 'json' };

export type { ExploreBatch, ExploreRequest, ExploreQuote, ExploreSeen } from './direct-delivery-explore-evidence-pages.ts';

// Keep the original line context when a quote starts in the middle of a line.
// Never count a comment or quoted example by dropping its opening delimiter.
function codeQuote(text: string, { quote, line, offset }: { quote: string; line: number; offset: number }) {
  let start = 0;
  for (let n = 1; n < line; n++) start = text.indexOf('\n', start) + 1;
  const prefix = text.slice(start, start + offset);
  return quote.split('\n').map((fragment, index) => {
    const before = index ? '' : prefix;
    const row = before + fragment;
    if (/^\s*(?:#|\/\/|\/\*|\*|['"`])/.test(row)) return '';
    let delimiter = '';
    let result = '';
    for (let i = 0; i < row.length; i++) {
      const ch = row[i]!;
      if (!delimiter && (ch === '#' || ch === '/' && ['/', '*'].includes(row[i + 1]!))) break;
      if (i >= before.length) result += delimiter ? ' ' : ch;
      if (delimiter && ch === '\\') { i++; continue; }
      if (delimiter === ch) delimiter = '';
      else if (!delimiter && ['"', "'", '`'].includes(ch)) delimiter = ch;
    }
    const statement = before.slice(before.lastIndexOf(';') + 1);
    if (/^\s*(?:import|from)\b/.test(statement)) return result.includes(';') ? result.slice(result.indexOf(';') + 1) : '';
    return result;
  }).join('\n');
}

// Reject obvious non-assertions before the verifier's semantic judgement. A
// comparison alone can be fixture setup, a command dispatcher, or a loop guard.
function assertion(quote: string) {
  const code = quote.split('\n').filter(line => !/^\s*(?:#|\/\/|\/\*|\*)/.test(line))
    .flatMap(line => line.split(';')).map(line => line.trim()).filter(line => !/^(?:import\b|from\b)/.test(line)).join('\n');
  return /\b(?:assert(?:\.\w+|[A-Z_]\w*)?|expect|should|verify|checkThat)\s*!?\s*\(\s*\S|\bassert\s+[\w(!]|\b(?:if|unless)\b[^;]{1,200}\b(?:throw|raise|fail|panic|exit)\b/.test(code)
    && !/\bassert(?:\.\w+)?[\s(]+(?:true|false|[0-9]+)\s*(?:$|[),;=])/i.test(code)
    && !/\b(\w+)\s*(?:===?|,)\s*\1\b/.test(code);
}

function implementation(path: string, quote: string, scripts: Set<string>) {
  if (scripts.has(path) || /(?:^|[\/._-])(?:__tests__|tests?|specs?|fixtures?|mocks?|stubs?)(?:[\/._-]|$)/i.test(path)) return false;
  return quote.split('\n').some(row => row.trim().length >= 4
    && !/^(?:#|\/\/|\/\*|\*|import\b|from\b|['"\x60]|require\b|print\s*\(|console\.log\b)/.test(row.trim()));
}

function executionQuote(doc: Document, quote: string, line: number) {
  if (!doc.stdout) return quote.trim() === doc.text.trim();
  // The first line is the command summary. Only the actual stdout part of a
  // supplied fragment can corroborate the execution result.
  const output = line === 1 ? quote.split('\n').slice(1).join('\n') : quote;
  return output.trim().length >= Math.min(4, doc.stdout.trim().length) && doc.stdout.includes(output);
}

type Proofs = ReturnType<typeof candidateProofs>;
type Inputs = {
  project: { projectRoot: string; deliveryId: string }; candidate: DirectFileSnapshot;
  checked: DirectCandidateEvidence[]; withArtifacts: (proofs: Proofs) => Proofs;
  dependencyInstalls: readonly ProjectDependencyReceipt[]; artifactEvidence: unknown;
  shared?: string; baselineComparison?: unknown;
};
type Port = Pick<ReturnType<typeof createDirectFilePort>, 'readCandidate'>;

function requireEvidence(valid: unknown): asserts valid {
  if (!valid) throw new Error('Evidence unavailable or quote not supported by supplied fragments');
}

// Rebuild from the same frozen objects for each check, including recovery and preflight.
// Keep the previous capped read (and therefore its retry basis) completely untouched.
async function complete(inputs: Inputs, port: Port, current: () => boolean) {
  const { project, candidate, checked } = inputs;
  const limited = checked.filter(file => file.textOmission === 'file-limit' || file.textOmission === 'request-limit');
  const paths = limited.map(file => file.path);
  if (!paths.length) return checked;
  const read = await port.readCandidate({ ...project, snapshot: candidate, paths, evidence: 'complete-verification' });
  requireEvidence(current());
  // An incomplete read must never turn a prefix into proof.
  if (!read.ok) return checked;
  const replacements = new Map(read.value.map(row => [row.path, row]));
  return checked.map(row => {
    const file = replacements.get(row.path);
    if (!file || file.text === undefined || file.textOmission || file.text.includes('\0') || file.sha256 !== row.sha256
      || file.size !== row.size || Buffer.byteLength(file.text) !== row.size || fileDigest(file.text) !== row.sha256) return row;
    return file;
  });
}

function executions(value: DirectDelivery, candidate: DirectFileSnapshot, criterion: string) {
  const runs = new Map<string, { entry: string; truncated: boolean; hasOutput: boolean }>();
  for (const job of value.jobs) for (const test of job.tests ?? []) {
    const truncated = !!(test.output?.stdoutTruncated || test.output?.stderrTruncated);
    const hasOutput = !!test.output?.stdout.trim();
    for (const { path } of test.commandEvidence?.entries ?? [{ path: test.inputPath }])
      runs.set(entryProof(candidate, criterion, job, test, path), { entry: path, truncated, hasOutput });
    if (!test.profile) runs.set(receiptDigest([candidate.id, criterion, test.inputPath, test.inputSha256, test.turnId, test.toolCallId]),
      { entry: test.inputPath, truncated, hasOutput });
  }
  return runs;
}

export async function frozenEvidence(value: DirectDelivery, inputs: Inputs, files: Port, bundle: JointBundle | undefined,
  active: () => boolean) {
  const { candidate, project, dependencyInstalls, shared, baselineComparison } = inputs;
  const rules = approvedJoint(value);
  const current = () => active() && (!bundle || bundle.current());
  requireEvidence(current() && candidate.id === value.integrated?.snapshot.id && project.deliveryId === value.id
    && project.projectRoot === value.projectRoot && !!rules.length === !!bundle);
  const local = await complete(inputs, files, current);
  const checked = [...local, ...bundle?.evidence ?? []];
  const authorized = new Map(candidate.files.map(file => [file.path, file]));
  for (const file of local) {
    const actual = authorized.get(file.path);
    requireEvidence(actual && actual.sha256 === file.sha256 && actual.size === file.size && portableFilePath(file.path));
  }
  for (const file of bundle?.evidence ?? []) {
    const source = bundle!.sources.find(row => row.path === file.path);
    requireEvidence(source && source.sha256 === file.sha256 && !authorized.has(file.path)
      && rules.some(rule => rule.modules.some(mod => mod.path === file.path && mod.projectId === source.projectId && mod.taskId === source.taskId)));
  }
  requireEvidence((bundle?.sources.length ?? 0) === (bundle?.evidence.length ?? 0));
  const readable = new Map(checked.filter(file => file.text !== undefined && !file.textOmission && !file.text.includes('\0')
    && Buffer.byteLength(file.text) === file.size && fileDigest(file.text) === file.sha256).map(file => [file.path, file.text!]));
  // Only preserve the existing verified export exception, never infer provenance from a path.
  const exports = new Set(dependencyInstalls.flatMap(row => row.files.filter(file => file.package && file.version && file.source
    && file.path !== row.lockPath).map(file => file.path)));
  const proofFiles = local.map((file, i) => exports.has(file.path) && inputs.checked[i]?.textOmission === 'file-limit'
    ? inputs.checked[i]! : file);
  const scripts = new Set(value.jobs.flatMap(job => [...job.testPaths ?? [], ...job.tests?.flatMap(test =>
    [test.inputPath, ...test.commandEvidence?.entries.map(entry => entry.path) ?? []]) ?? []]));
  for (const rule of rules) scripts.add(rule.entry);
  return { current, rules, local, checked, authorized, readable, proofFiles, scripts };
}

export async function exploreEvidence(value: DirectDelivery, inputs: Inputs, files: Port, bundle: JointBundle | undefined,
  active: () => boolean) {
  const { candidate, dependencyInstalls, shared, baselineComparison } = inputs;
  const { current, rules, checked, authorized, readable, proofFiles, scripts } =
    await frozenEvidence(value, inputs, files, bundle, active);
  const proofs = inputs.withArtifacts(candidateProofs(value, candidate, proofFiles, 'verified-file-port-readback'));
  const entries: Entry[] = [];
  const docs = new Map<string, Document>();
  const scope = receiptDigest([value.identity, value.id, value.revisionId, candidate.id, value.contract?.digest, bundle?.sources]);
  function add(meta: Omit<Entry, 'id' | 'readable'>, text?: string, proof?: string, stdout?: string) {
    const id = text === undefined ? undefined : receiptDigest([scope, entries.length, meta, proof]).slice(0, 16);
    const entry = { ...meta, readable: text !== undefined, id };
    entries.push(entry);
    if (text !== undefined && id) docs.set(id, { entry, text, proof, stdout });
  }
  for (const { path, size, sha256 } of [...candidate.files, ...bundle?.evidence ?? []]) {
    const source = bundle?.sources.find(row => row.path === path)?.projectId ?? 'candidate';
    add({ kind: 'file', path, size, sha256, source }, readable.get(path));
  }
  for (const [kind, text] of [['shared', shared], ['diff', JSON.stringify(baselineComparison)]] as const)
    if (text) add({ kind, source: kind, size: Buffer.byteLength(text), sha256: fileDigest(text) }, text);

  const items = proofs.map(check => {
    const id = check.criterionId;
    const runs = executions(value, candidate, id);
    let receipts = 0;
    for (const proof of check.proofs) {
      const run = runs.get(proof.id);
      const stdout = proof.output?.stdout;
      const text = proof.detail + (stdout ? '\n' + stdout : '');
      const source = run ? 'execution' : proof.detail.includes(' · Verified ') ? 'dependency' : 'artifact';
      if (!run && check.paths?.some(path => proof.detail === path + ' · SHA-256 ' + authorized.get(path)?.sha256)) continue;
      add({ kind: 'receipt', items: [id], source, size: Buffer.byteLength(text), sha256: fileDigest(text), entry: run?.entry,
        stdoutTruncated: !!(run?.truncated || proof.output?.stdoutTruncated || run?.hasOutput && !stdout) }, text, proof.id, stdout);
      receipts++;
    }
    for (const { manager, manifestPath, manifestSha256, lockPath, lockSha256, files } of dependencyInstalls) {
      const paths = new Set(check.paths);
      if (!paths.has(manifestPath) && !files.some(file => paths.has(file.path))) continue;
      const text = JSON.stringify({ manager, manifestPath, manifestSha256, lockPath, lockSha256, files });
      add({ kind: 'receipt', items: [id], source: 'dependency', size: Buffer.byteLength(text), sha256: fileDigest(text) }, text);
      receipts++;
    }
    return { id, missing: check.missing, receipts };
  });
  const fingerprint = receiptDigest([scope, entries, proofs, dependencyInstalls, inputs.artifactEvidence]);
  const { page, take, locate, extract, find, replay } = evidencePages(entries, docs, items.map(item => item.id), current);

  function validate(report: DirectVerification, seen: ExploreSeen[], proofsCurrent: boolean, quotes: Record<string, ExploreQuote[]> = {}) {
    requireEvidence(report.candidate === candidate.id);
    const parts = replay(seen);
    const supplied = (id: string, quote: string) => {
      try { return !!find(parts, { id, quote }); } catch { return false; }
    };
    checkJointReport(report, rules, checked, proofs, bundle?.sources ?? [], proofsCurrent);
    for (const row of report.rows) {
      if (row.status !== 'pass') continue;
      const rule = rules.find(rule => rule.criterionId === row.id);
      const check = proofs.find(check => check.criterionId === row.id);
      const criterion = value.contract?.value.acceptance.find(item => item.id === row.id);
      requireEvidence(check && criterion && !check.missing.length && check.proofs.length);
      const receipts = [...docs.values()].filter(({ entry }) => entry.kind === 'receipt' && entry.items?.includes(row.id));
      if (rule) {
        // The original semantic checks ran above. Further restrict each source to
        // its actual sent fragments and all output quotes to one sent execution.
        const cites: { path: string; implementation: string; call: string; assertion: string; output: string }[] = JSON.parse(row.detail);
        const paths = [rule.entry, ...rule.modules.filter(mod => !mod.projectId).map(mod => mod.path)];
        const from = (path: string, quote: string) => entries.some(e => e.path === path && e.id && supplied(e.id, quote));
        requireEvidence(cites.every(c => from(c.path, c.implementation) && paths.some(path => from(path, c.call))
          && paths.some(path => from(path, c.assertion))) && receipts.some(doc => doc.entry.entry === rule.entry
            && cites.every(c => doc.stdout?.includes(c.output) && supplied(doc.entry.id!, c.output))));
        continue;
      }
      const cited = quotes[row.id] ?? [];
      for (const quote of cited) find(parts, quote);
      const paths = new Set(check.paths);
      const sources = cited.filter(q => paths.has(docs.get(q.id)?.entry.path ?? ''));
      const identityOnly = receipts.some(doc => doc.proof && doc.entry.source === 'dependency'
        && cited.some(q => q.id === doc.entry.id));
      const terms = messages['zh-CN'];
      const inventory = /inventory|file list|file names?|unchanged|\bexists?\b/i.test(criterion.behavior)
        || terms.inventoryTerms.some(term => criterion.behavior.includes(term));
      const identity = /present|version|identity/i.test(criterion.behavior)
        || terms.identityTerms.some(term => criterion.behavior.includes(term));
      if (criterion.capability !== 'module-shell') {
        requireEvidence(sources.length || identityOnly && identity
          || inventory && cited.some(q => q.id === 'index' && paths.has(q.quote)));
        continue;
      }
      const behavioral = value.selfTestProfile === 'worker-test/v1';
      const code = sources.map(q => {
        const doc = docs.get(q.id)!;
        return { path: doc.entry.path!, text: codeQuote(doc.text, find(parts, q)) };
      });
      requireEvidence(receipts.some(doc => doc.entry.entry && !doc.entry.stdoutTruncated
        && cited.some(q => q.id === doc.entry.id && (!behavioral || executionQuote(doc, q.quote, find(parts, q).line)))
        && code.some(q => q.path === doc.entry.entry && (!behavioral || assertion(q.text)))
        && (!behavioral || code.some(q => implementation(q.path, q.text, scripts)))));
    }
    requireEvidence(current());
  }
  requireEvidence(current());
  return { items, entries, checked, proofs, fingerprint, page, take, locate, extract, validate };
}
