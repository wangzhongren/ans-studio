import type { DirectDelivery, DirectJointDeclaration } from '../../src/model/direct-delivery.ts';
import type { ProjectDependencyReceipt, VerifierReference, VerifierToolArgs } from '../../src/model/runtime.ts';
import { receiptDigest, type DirectCriterionProof } from '../../src/pipeline/orchestration/direct-delivery.ts';
import type { Entry } from './direct-delivery-explore-evidence-pages.ts';
import { compiledJointDetail, compiledReceipt, localCompiledJoint, type CompiledJointReview } from './direct-delivery-receipt-chain.ts';
import { fileDigest } from './direct-delivery-file-store.ts';
import { rejectSubmission, type FeedbackReason } from './direct-delivery-feedback.ts';
import messages from './direct-delivery-explore-host.json' with { type: 'json' };
import copy from './direct-delivery-joint-flow.json' with { type: 'json' };

type Rule = NonNullable<DirectDelivery['contract']>['value']['acceptance'][number];
type Meta = Omit<Entry, 'id' | 'readable'>;
export type Citation = {
  use: VerifierReference['use']; entry: Entry; channel?: 'stderr' | 'stdout'; index?: boolean;
  line: number; offset: number; quote: string;
};

function ensure(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}
const terms = copy['zh-CN'];
const stdout = (rule: Rule) => /\bstdout\b|standard output/i.test(rule.behavior) || rule.behavior.includes(terms.stdout);
const behavioral = (rule: Rule) => rule.capability === 'module-shell'
  || /\b(?:assertions?|test doubles?|exercise|drive|spy|mock|stub)\b/i.test(rule.behavior)
  || terms.testBehavior.some(term => rule.behavior.includes(term));

// Inspection of test behavior must refer to an execution from the same owner.
// Attach that exact proof and expand the citation scope to its verified inputs.
function attachRuns(rule: Rule, check: DirectCriterionProof, checks: DirectCriterionProof[]) {
  if (rule.capability === 'module-shell' || !behavioral(rule)) return;
  const paths = new Set(check.paths);
  const eligible = checks.filter(other => !other.joint && !other.missing.length
    && other.proofs.some(p => p.execution && paths.has(p.execution.entry)));
  const runs = new Map(eligible.flatMap(other => other.proofs.flatMap(p => p.execution && paths.has(p.execution.entry)
    ? [[p.execution.receiptDigest, p] as const] : [])));
  if (!runs.size) check.missing.push('No matching approved test execution for this inspection.');
  check.proofs.push(...runs.values());
  check.fingerprint = receiptDigest([check.fingerprint, [...runs.keys()]]);
}

export function sessionReceipts(value: DirectDelivery, checks: DirectCriterionProof[], scripts: Set<string>,
  dependencies: readonly ProjectDependencyReceipt[], add: (meta: Meta, text: string, stderr?: string) => void) {
  const receipts = new Map<string, { entry: Meta; text: string; stderr?: string }>();
  const items = checks.map(check => {
    const id = check.criterionId;
    const rule = value.contract!.value.acceptance.find(row => row.id === id)!;
    const behavior = value.selfTestProfile === 'worker-test/v1' && behavioral(rule);
    if (check.receiptRule && behavior && (!check.proofs.some(p => p.execution)
      || check.observations?.some(row => row.status === 'failed')) && !check.missing.length)
      check.missing.push('Missing or conflicting execution evidence for this behavior.');
    if (!check.receiptRule && behavior && rule.capability !== 'module-shell') attachRuns(rule, check, checks.filter(other =>
      value.contract!.value.acceptance.some(row => row.id === other.criterionId && row.capability === 'module-shell')));
    const ids = new Set<string>();
    function collect(source: string, text: string, entry?: string, stderr?: string, sha256 = fileDigest(text),
      issuer?: Meta['issuer'], channels?: Meta['channels']) {
      const key = issuer ? receiptDigest([issuer, entry, sha256]) : sha256;
      const prior = receipts.get(key);
      if (prior) {
        if (!prior.entry.items!.includes(id)) prior.entry.items!.push(id);
      } else {
        receipts.set(key, { entry: { ...(issuer && { issuer, channels }), kind: 'receipt', items: [id], source, entry, sha256,
          size: Buffer.byteLength(text) + Buffer.byteLength(stderr ?? '') }, text, stderr });
      }
      ids.add(key);
    }
    for (const { detail, execution } of [...check.proofs, ...check.observations?.map(execution => ({ detail: '', execution })) ?? []]) {
      if (!execution) {
        if (detail.includes(' · Verified ')) collect('dependency', detail);
        else if (detail.includes(' · node --check ')) collect('syntax', detail);
        else if (!check.paths?.some(path => detail.startsWith(path + ' · SHA-256 '))) collect('artifact', detail);
        continue;
      }
      const job = value.jobs.find(job => job.id === execution.jobId);
      const matches = job?.tests?.filter(t => t.turnId === execution.turnId && t.toolCallId === execution.toolCallId);
      const test = matches?.[0];
      if (check.receiptRule) {
        const { itemId, roleId, jobId, turnId, toolCallId, status, entry, receiptDigest: digest, stdoutDigest, stderrDigest } = execution;
        ensure(itemId && roleId && status && job?.itemId === itemId && job.role === roleId
          && matches?.length === 1 && test && receiptDigest(test) === digest,
        'Wrong execution issuer.');
        const issuer = { itemId, roleId, jobId, turnId, toolCallId, status };
        const channels = { stdout: stdoutDigest, stderr: stderrDigest };
        if (status !== 'passed' && (!test.output || test.output.stdoutTruncated || test.output.stderrTruncated)) {
          collect('observation', JSON.stringify({ issuer, channels, incomplete: true }), entry, undefined, digest, issuer, channels);
          continue;
        }
        ensure(test.output && !test.output.stdoutTruncated && !test.output.stderrTruncated
          && fileDigest(test.output.stdout) === stdoutDigest && fileDigest(test.output.stderr) === stderrDigest,
        'Incomplete or mismatched execution receipt.');
        scripts.add(entry);
        collect('execution', test.output.stdout, entry, test.output.stderr, digest, issuer, channels);
        continue;
      }
      ensure(matches?.length === 1 && test?.output && receiptDigest(test) === execution.receiptDigest
        && !test.output.stdoutTruncated && !test.output.stderrTruncated
        && fileDigest(test.output.stdout) === execution.stdoutDigest && fileDigest(test.output.stderr) === execution.stderrDigest,
      'Incomplete or mismatched execution receipt.');
      scripts.add(execution.entry);
      collect('execution', test.output.stdout, execution.entry, test.output.stderr, execution.receiptDigest);
    }
    for (const dep of dependencies) {
      if (check.paths?.includes(dep.manifestPath) || dep.files.some(file => check.paths?.includes(file.path))) {
        const { manager, manifestPath, manifestSha256, lockPath, lockSha256, files } = dep;
        collect('dependency-manifest', JSON.stringify({ manager, manifestPath, manifestSha256, lockPath, lockSha256, files }));
      }
    }
    return { id, missing: check.missing, receipts: ids.size, behavior,
      ...(behavior && (check.joint || stdout(rule)) ? { channel: 'stdout' } : {}) };
  });
  for (const { entry, text, stderr } of receipts.values()) add(entry, text, stderr);
  return items;
}


// Mask comments, docstrings and literal examples without changing any offsets.
// Scan the whole file so a quote starting in a comment cannot turn into code.
function code(text: string, python: boolean) {
  const token = python
    ? /#[^\n]*|'''[\s\S]*?(?:'''|$)|"""[\s\S]*?(?:"""|$)|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'/g
    : /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|\x60(?:\\[\s\S]|[^\x60\\])*\x60|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'/g;
  return text.replace(token, match => match.replace(/[^\n]/g, ' '));
}
const escape = (input: string) => input.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
const nonBusiness = /(?:^|[\/._-])(?:__tests__|tests?|specs?|fixtures?|mocks?|stubs?|benchmarks?)(?:[\/._-]|$)/i;
function statement(cite: Citation, source: string) {
  const text = code(source, cite.entry.path!.endsWith('.py'));
  const start = text.split('\n', cite.line - 1).reduce((n, line) => n + line.length + 1, cite.offset);
  return text.slice(start, start + cite.quote.length).split(/\n|;/).filter((line, i) => {
    const context = i ? line : text.slice(Math.max(text.lastIndexOf('\n', start - 1), text.lastIndexOf(';', start - 1)) + 1, start) + line;
    return !/^\s*(?:import\b|from\b|require\b|print\s*\(|console\.log\b|(?:const|var|let)\b.*=\s*require\s*\()/.test(context);
  }).join('\n');
}
function implementation(cite: Citation, source: string, scripts: Set<string>) {
  const path = cite.entry.path!;
  return !scripts.has(path) && !nonBusiness.test(path) && !/(?:Spec|Test|Mock|Stub|Fixture)\.[^.]+$/.test(path)
    && statement(cite, source).split('\n').some(line => line.trim().length >= 4 && /[a-z_$]/i.test(line)
      && /(?:[=(){}:+*/<>-]|\b(?:return|raise|throw)\b)/.test(line));
}

function validAssertion(line: string) {
  const assertion = /\b(?:assert(?:\.\w+|[A-Z_]\w*)?|expect|should|verify|checkThat)(?:\s*\(|\s+)(.*)/.exec(line);
  if (!assertion) return /\b(?:if|unless)\s+.*[a-z_]\w*.+\b(?:throw|raise)\s+(?:new\s+)?AssertionError\b/i.test(line);
  const expr = assertion[1]!.trim().replace(/\)+\s*$/, '').trim();
  if (!expr || /^(?:true|false|none|null|undefined|[0-9]+)\s*$/i.test(expr)
    || /(?:\|\||\bor\b)\s*(?:true|1)\b|^(?:true|1)\s*(?:\|\||\bor\b)/i.test(expr)
    || /^([\w.]+)\s*(?:===?|,|is)\s*\1(?:[,\s)]|$)/.test(expr)) return false;
  const names = expr.match(/[a-zA-Z_$][\w$]*/g) ?? [];
  return names.some(name => !/^(?:True|False|true|false|None|null|undefined|and|or|not|is|in)$/.test(name));
}

// Resolve a Python module alias, a named ES import, or a CommonJS binding.
// Reject replacement of the imported module or its tested member even when
// the cited line itself has a plausible call.
function calls(path: string, source: string, script: string, located?: string) {
  const name = path.split('/').at(-1)!.replace(/\.[^.]+$/, '');
  const base = escape(name);
  const python = path.endsWith('.py');
  const body = code(script, python);
  const module = new RegExp('\\bimport\\s+(?:\\w+\\.)*' + base + '\\b(?:\\s+as\\s+(\\w+))?').exec(body);
  const own = new RegExp('\\bfrom\\s+(?:\\w+\\.)*' + base + '\\s+import\\s+([\\w, ]+)').exec(body);
  const js = new RegExp('(?:import\\s+(.*?)\\s+from\\s+|(?:const|var|let)\\s+(\\w+)\\s*=\\s*require\\s*\\(\\s*)[\\x22\\x27](?:[^\\x22\\x27]*/)?'
    + base + '(?:\\.[\\w]+)?[\\x22\\x27]').exec(script);
  const targets = new Map<string, string>();
  if (module) targets.set(module[1] ?? name, '');
  if (js?.[2]) targets.set(js[2], '');
  for (const member of (own?.[1] ?? js?.[1] ?? '').replace(/[{}]/g, '').split(',')) {
    const [key, alias] = member.trim().split(/\s+as\s+/);
    if (key) targets.set(alias ?? key, key === '*' ? '' : key);
  }
  const sourceCode = code(source, python);
  const names: string[] = [];
  for (const [alias, target] of targets) {
    if (!/^\w+$/.test(alias)) continue;
    const variable = escape(alias);
    const imports = python ? /\b(?:import|from)\b/ : /\b(?:import|require)\b/;
    if (!imports.test(body)) continue;
    const rebinding = new RegExp('\\b(?:def|function|class)\\s+' + variable + '\\b|\\b' + variable
      + '(?:\\s*\\.\\s*\\w+)?\\s*=(?!=)|\\b(?:setattr|patch\\.object)\\s*\\(\\s*' + variable + '\\s*,');
    const modified = body.split(/\n|;/).some(row => rebinding.test(row) && !/\brequire\s*\(/.test(row));
    if (modified || new RegExp('(?:sys\\.modules\\s*\\[|(?:patch|mock|doMock)\\s*\\()\\s*[\\x22\\x27](?:\\.\\/)?'
      + base + '(?:\\.|[\\x22\\x27])').test(script)) continue;
    const pattern = new RegExp('\\b' + variable + '(?:\\.(\\w+))?\\s*\\(', 'g');
    if (!located && target && new RegExp('\\bexport\\s+const\\s+' + escape(target) + '\\s*=').test(sourceCode)
      && body.split('\n').some(line => validAssertion(line) && new RegExp('\\b' + variable + '\\b').test(line))) names.push(target);
    for (const hit of (located ?? body).matchAll(pattern)) {
      const member = hit[1] ?? target;
      if (!member && !/module\.exports\s*=|export\s+default/.test(sourceCode)) continue;
      if (member && !new RegExp('\\b' + escape(member) + '\\b').test(sourceCode)) continue;
      names.push(member || alias);
    }
  }
  return names;
}

function executionResult(rule: Rule, cite: Citation, script: string, assertion: Citation) {
  const output = cite.quote.trim();
  if (!output || /^(?:ok|pass(?:ed)?|success|exit\s*0|0)$/i.test(output)) return false;
  const tests = [...script.matchAll(/^\s*def\s+(test_\w+)\s*\(/gm)].map(hit => hit[1]!);
  const named = tests.filter(name => output.includes(name));
  const expected = Number(/^AC[-_]?(\d+)$/i.exec(rule.id)?.[1]);
  const target = tests.find(name => Number(/^test_ac_?(\d+)(?:_|$)/i.exec(name)?.[1]) === expected);
  const labeled = [...output.matchAll(/\bAC[-_]?(\d+)\b/gi)];
  if (expected && labeled.length && !labeled.some(match => Number(match[1]) === expected)) return false;
  // When the assertion and a measured output explicitly name the same value,
  // do not accept a different literal (even if the process returned zero).
  const values = [...assertion.quote.matchAll(/\bassert(?:\.equal|Equal)?\s*[( ]\s*(\w+)\s*(?:===?|,)\s*(-?\d+(?:\.\d+)?)\s*(?:\)|$)/gm)];
  for (const [, key, expectedValue] of values) {
    const observed = [...output.matchAll(new RegExp('\\b' + key + '\\s*[:=]\\s*(-?\\d+(?:\\.\\d+)?)\\b', 'g'))];
    if (observed.length && !observed.some(match => Number(match[1]) === Number(expectedValue))) return false;
  }
  const from = script.split('\n', assertion.line - 1).reduce((n, row) => n + row.length + 1, assertion.offset);
  const covered = (name: string) => {
    const start = script.indexOf('def ' + name + '(');
    const end = script.indexOf('def test_', start + 5);
    return (end < 0 || from < end) && from + assertion.quote.length > start && code(script, true).slice(Math.max(start, from),
      Math.min(from + assertion.quote.length, end < 0 ? Infinity : end)).split('\n').some(validAssertion);
  };
  if (target && (!named.includes(target) || !covered(target))) return false;
  if (stdout(rule)) {
    if (cite.channel !== 'stdout') return false;
    // A runner summary or test name is not the requested measured output.
    return output.split('\n').some(line => {
      const data = line.replace(/^test_\w+\s*\([^)]*\).*?\.\.\.\s*/, '').trim();
      return data.length >= 6 && !/^(?:Ran \d+|OK\b|tests?(?:_run)?[:\s=]|.*\bfailures?[\s=:]|test_\w+\s*\()/i.test(data)
        && /[a-zA-Z_\u4e00-\u9fff]/.test(data) && /[=:]|\d|true|false/i.test(data)
        && !script.includes(data);
    });
  }
  if (named.length) return named.some(name => covered(name)) && /\bok\b|passed|…\s*✓/i.test(output);
  if (tests.length && cite.channel === 'stderr') return false;
  return /(?:^|\n)\s*(?:[ℹ#]\s*pass\s+[1-9]|ok\s+\d+\s+-|[✔✓]\s+\S)/m.test(output)
    || output.length >= 4 && !script.includes(output) && /[=:]|\d|true|false/i.test(output);
}

function jointDetails(rule: DirectJointDeclaration, cites: Citation[], files: Map<string, string>, scripts: Set<string>,
  validate: typeof ensure) {
  const byUse = (use: Citation['use']) => cites.filter(c => c.use === use);
  const locations = [rule.entry, ...rule.modules.filter(row => !row.projectId).map(row => row.path)];
  const execution = byUse('result')[0]?.entry;
  validate(execution?.entry === rule.entry && cites.length === rule.modules.length * 4,
    'Cite implementation, call, assertion and stdout result for each declared module in order.');
  return JSON.stringify(rule.modules.map(({ path }, i) => {
    const [impl, call, assertion, result] = (['implementation', 'call', 'assertion', 'result'] as const).map(use => byUse(use)[i]!);
    validate(impl && call && assertion && result && impl.entry.path === path && files.has(path)
      && implementation(impl, files.get(path)!, scripts)
      && locations.includes(call.entry.path!) && locations.includes(assertion.entry.path!)
      && result.entry === execution && result.channel === 'stdout' && result.quote.includes(path),
    'Missing joint implementation, local call, local assertion or same-run stdout.');
    const source = files.get(call.entry.path!)!;
    const called = statement(call, source);
    validate(calls(path, files.get(path)!, source, called).length
      && statement(assertion, files.get(assertion.entry.path!)!).split('\n').some(validAssertion)
      && !locations.some(name => /\b(?:mock|stub|fake|dummy)\w*\b/i.test(code(files.get(name)!, name.endsWith('.py')))),
    'Unverified joint call or assertion. Check imported modules and downstream state.');
    return { path, implementation: impl.quote, call: call.quote, assertion: assertion.quote, output: result.quote };
  }));
}

// A test inspection may cite code exercised by its own verified entry. Use
// exactly the same scope for packaging, explicit reads and citation checks.
export function citationPaths(value: DirectDelivery, check: DirectCriterionProof, joint: DirectJointDeclaration | undefined,
  files: Map<string, string>) {
  const rule = value.contract!.value.acceptance.find(row => row.id === check.criterionId)!;
  const paths = new Set([...check.paths ?? [], ...joint?.modules.map(row => row.path) ?? []]);
  const runs = check.proofs.flatMap(proof => proof.execution ?? []);
  if (check.receiptRule) {
    if (behavioral(rule) && (!joint || localCompiledJoint(joint))) for (const run of [...runs, ...check.observations ?? []])
      for (const path of run.inputPaths ?? []) paths.add(path);
    return paths;
  }
  if (behavioral(rule) && rule.capability !== 'module-shell') {
    for (const { jobId } of runs) {
      const job = value.jobs.find(j => j.id === jobId);
      const item = value.contract!.value.workItems.find(i => i.id === job?.itemId && i.roleId === job?.role);
      for (const path of files.keys()) if (item?.paths.some(p => p === path || p.endsWith('/') && path.startsWith(p))) paths.add(path);
    }
  }
  return paths;
}

export function validateCitations(value: DirectDelivery, check: DirectCriterionProof, args: VerifierToolArgs['verify_submit'],
  cites: Citation[], rules: DirectJointDeclaration[], files: Map<string, string>, scripts: Set<string>,
  compiled?: Map<string, CompiledJointReview>, feedbackRule?: 1) {
  const rule = value.contract!.value.acceptance.find(row => row.id === args.id)!;
  const joint = rules.find(row => row.criterionId === args.id);
  const paths = citationPaths(value, check, joint, files);
  const runs = check.proofs.flatMap(proof => proof.execution ?? []);
  const fields = (selected: Citation[]) => {
    const included = new Set(selected);
    return cites.flatMap((c, i) => included.has(c) ? ['refs[' + i + '].id'] : []).join(', ') || 'refs';
  };
  function verify(ok: unknown, message: string, reason: FeedbackReason = joint ? 'joint' : 'chain', field?: string): asserts ok {
    if (!ok && feedbackRule) rejectSubmission(field ?? fields(cites), reason);
    ensure(ok, message);
  }
  for (const [i, cite] of cites.entries()) {
    verify(cite.entry.path ? paths.has(cite.entry.path) : cite.entry.kind !== 'receipt'
      || cite.entry.items?.includes(rule.id), 'Wrong input for this criterion. Check the paths and receipt.',
      'unknown', 'refs[' + i + '].id');
  }
  const body = cites.filter(cite => !cite.index && cite.entry.path);
  if (args.status !== 'pass') {
    verify(args.status !== 'defect' || body.length || cites.some(c => c.entry.kind === 'receipt'),
      'Cite actual file or receipt evidence of the defect.', 'body', 'refs');
    return args.detail;
  }
  if (check.receiptRule && (behavioral(rule) || joint) && value.selfTestProfile === 'worker-test/v1') {
    if (feedbackRule) {
      const missing = ['implementation', 'assertion', 'result', ...(joint ? ['call'] : [])]
        .filter(use => !cites.some(c => c.use === use));
      if (missing.length) rejectSubmission('refs', 'missing', missing.join(', '));
      const wrong = cites.findIndex(c => c.use === 'result' && (joint || stdout(rule)) && c.channel !== 'stdout');
      if (wrong !== -1) rejectSubmission('refs[' + wrong + '].id', 'result');
    }
    verify(!check.observations?.some(row => row.status === 'failed'), 'Resolve conflicting executions before passing.', 'status', 'status');
    const results = cites.filter(c => c.use === 'result');
    const entry = results[0]?.entry;
    const run = runs.find(row => row.receiptDigest === entry?.sha256 && row.entry === entry.entry && row.jobId === entry.issuer?.jobId);
    if (feedbackRule && results.some(c => c.entry !== entry)) rejectSubmission(fields(results), 'run');
    verify(entry?.issuer?.status === 'passed' && run?.status === 'passed' && files.has(run.entry)
      && results.every(c => c.entry === entry && (!stdout(rule) || c.channel === 'stdout'))
      && body.every(c => files.has(c.entry.path!) && (run.inputPaths?.includes(c.entry.path!)
        || joint?.modules.some(module => module.projectId && module.path === c.entry.path))),
    'Cite authorized inputs and output of the same successful execution.', 'run');
    if (!joint && rule.capability === 'module-shell') verify(body.some(c => c.use === 'implementation'
      && check.paths?.includes(c.entry.path!)), 'Cite the implementation under review.', 'body', fields(body.filter(c => c.use === 'implementation')));
  }
  if (check.receiptRule && joint && localCompiledJoint(joint)) {
    const entry = cites.find(c => c.use === 'result')?.entry;
    const proof = check.proofs.find(p => p.execution && p.execution.receiptDigest === entry?.sha256
      && p.execution.jobId === entry.issuer?.jobId && p.execution.entry === joint.entry);
    const run = proof?.execution;
    const launch = run && value.jobs.find(job => job.id === run.jobId)?.tests?.find(test =>
      test.turnId === run.turnId && test.toolCallId === run.toolCallId && receiptDigest(test) === run.receiptDigest);
    ensure(proof && launch && launch.joint?.criterionIds.includes(joint.criterionId) && launch.joint.sources.length === 0
      && launch.output?.stdout === proof.output?.stdout, 'Check the approved local joint execution.');
    const context = { proofId: proof.id, argv: launch.argv, cites };
    const detail = compiledJointDetail(joint, files, check, context);
    verify(detail, 'Cite each module in order. Trace each implementation and invocation to a measured assertion and its complete same-run stdout line.');
    compiled?.set(joint.criterionId, context);
    return detail;
  }
  if (joint) return jointDetails(joint, cites, files, scripts, verify);
  if (!behavioral(rule) || value.selfTestProfile !== 'worker-test/v1') {
    if (value.contract!.value.reviewMode === 'execution') {
      for (const cite of body.filter(row => row.use === 'implementation')) {
        const path = cite.entry.path!;
        const source = files.get(path);
        verify(source && cite.quote.trim(), 'Cite a readable implementation.');
        if (/\.(?:[cm]?[jt]sx?|py|java|cs|cpp|c|go|rs)$/i.test(path)) {
          const located = statement(cite, source);
          verify(/[\p{L}_$]/u.test(located) && /[=(){}:+*/<>-]|\b(?:return|raise|throw)\b/.test(located),
            'Cite implementation code. Imports, comments and printed output alone do not qualify.');
        }
      }
    }
    const inventory = /inventory|file list|file names?|unchanged|\bexists?\b/i.test(rule.behavior)
      || messages['zh-CN'].inventoryTerms.some(term => rule.behavior.includes(term));
    const identity = /present|version|identity/i.test(rule.behavior)
      || messages['zh-CN'].identityTerms.some(term => rule.behavior.includes(term));
    verify(body.some(c => ['implementation', 'evidence'].includes(c.use)) || inventory && cites.some(c => c.index)
      || identity && cites.some(c => c.entry.source === 'dependency'),
    'Read and cite the relevant file body as evidence.', 'body', 'refs');
    if (rule.capability === 'module-shell') verify(cites.some(c => c.entry.source === 'syntax'
      && body.some(f => c.quote.includes(f.entry.path!))), 'Read and cite the syntax receipt for this file.');
    return args.detail;
  }
  const impl = body.filter(c => c.use === 'implementation' && implementation(c, files.get(c.entry.path!)!, scripts));
  const results = cites.filter(c => c.use === 'result');
  const assertions = body.filter(c => c.use === 'assertion');
  verify(impl.length && assertions.length && results.length && results.every(c => c.entry.source === 'execution'
    && c.entry === results[0]!.entry && runs.some(run => run.receiptDigest === c.entry.sha256)),
  'Cite business implementation, effective entry assertion and matching execution result.');
  const script = files.get(results[0]!.entry.entry!);
  if (check.receiptRule && script && results[0]!.entry.entry!.endsWith('.py')
    && assertions.some(c => c.entry.path?.endsWith('.cs'))) {
    const run = runs.find(row => row.jobId === results[0]!.entry.issuer?.jobId && row.receiptDigest === results[0]!.entry.sha256
      && row.entry === results[0]!.entry.entry)!;
    const targets = rule.capability === 'module-shell' ? impl.filter(c => check.paths?.includes(c.entry.path!)) : impl;
    const launch = value.jobs.find(job => job.id === run.jobId)?.tests?.find(test =>
      test.turnId === run.turnId && test.toolCallId === run.toolCallId && receiptDigest(test) === run.receiptDigest);
    ensure(launch, 'Invalid execution record.');
    verify(compiledReceipt(script, run, files, args.id, cites, targets, launch.argv),
      'Check the generated entry, real receiver, assertion and full result line with matching input and source hashes.');
    return args.detail;
  }
  verify(script && assertions.every(c => c.entry.path === results[0]!.entry.entry)
    && assertions.some(c => statement(c, script).split('\n').some(validAssertion)),
  'Cite an effective assertion in the executed entry. Imports, comments and constants do not qualify.', 'assertion', fields(assertions));
  const invoked = impl.filter(cite => value.contract!.value.reviewMode !== 'execution'
    || rule.capability !== 'module-shell' || check.paths?.includes(cite.entry.path!))
    .flatMap(c => calls(c.entry.path!, files.get(c.entry.path!)!, script));
  verify(invoked.length, 'Check the real imported implementation call. A substituted target cannot pass.', 'call');
  if (/\b(?:recording|fake)\w*/i.test(code(script, true)) && invoked.some(name => name === 'draw' || name === 'main')) {
    const test = code(script, true);
    verify(/\b(?:append|record|push)\s*\(/.test(test) && /\b(?:raise|throw|assert)\b/.test(test)
      && /\b(?:calls|record|events|history|frames|logs?)\b/.test(test),
    'Check strict argument recording and assertions on observed calls.');
  }
  verify(results.some(result => assertions.some(assertion => executionResult(rule, result, script, assertion))),
    stdout(rule) ? 'Cite measured stdout for this criterion, not a runner summary.'
      : 'Read the matching test result and assertion. An exit code or unrelated output is insufficient.');
  return args.detail;
}
