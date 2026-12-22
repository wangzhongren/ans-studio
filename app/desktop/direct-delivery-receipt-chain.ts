import type { DirectExecutionEvidence, DirectCandidateEvidence, DirectJointDeclaration } from '../../src/model/direct-delivery.ts';
import { fileDigest } from './direct-delivery-file-store.ts';
import type { Citation } from './direct-delivery-session-receipts.ts';

// Only inspect authenticated, readable inputs. Never evaluate a candidate
// script, compile a second copy or resolve a path on the host.
type Unit = { path: string; text: string; code: string };
type Method = { unit: Unit; owner: string; name: string; start: number; end: number; args: string[]; delegated?: number; body: string };
type Range = { start: number; end: number };
const blank = (s: string) => s.replace(/[^\n]/g, ' ');
const literal = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|@"(?:""|[^"])*"|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'/g;
const quoted = (s: string) => {
  if (!/^"(?:\\.|[^"\\])*"$/.test(s)) return;
  try { return JSON.parse(s) as string; } catch { return; }
};

function close(text: string, start: number) {
  let depth = 0;
  const open = text[start], end = open === '(' ? ')' : open === '[' ? ']' : '}';
  for (let i = start; i < text.length; ++i) {
    if (text[i] === open) depth++;
    if (text[i] === end && !--depth) return i;
  }
  return -1;
}

// Count top-level arguments only. Nested expressions belong to the same
// argument. If an overload remains ambiguous, no method is selected.
function arity(text: string, at: number) {
  const stop = close(text, at);
  if (stop < 0) return -1;
  if (!text.slice(at + 1, stop).trim()) return 0;
  let count = 1;
  for (let i = at + 1; i < stop; ++i) {
    if ('({['.includes(text[i]!)) {
      const end = close(text, i);
      if (end <= i || end > stop) return -1;
      i = end;
    } else if (text[i] === ',') count++;
  }
  return count;
}

function overlap(unit: Unit, cite: Citation, range: Range) {
  if (unit.path !== cite.entry.path) return false;
  const start = unit.text.split('\n', cite.line - 1).reduce((n, line) => n + line.length + 1, cite.offset);
  return start < range.end && start + cite.quote.length > range.start;
}

function inspect(unit: Unit) {
  const methods: Method[] = [];
  const code = unit.code;
  for (const head of code.matchAll(/\b(?:class|struct)\s+(\w+)[^{;]*\{/g)) {
    const owner = head[1]!;
    const at = head.index + head[0].length;
    const end = close(code, at - 1);
    const pattern = /\b(\w+)\s*\(([^(){};]*)\)\s*(?::\s*this\s*(\([^(){};]*\))\s*)?(?:\{|=>)/g;
    pattern.lastIndex = at;
    for (;;) {
      const match = pattern.exec(code);
      if (!match || match.index >= end) break;
      const start = pattern.lastIndex;
      const stop = code[start - 1] === '{' ? close(code, start - 1) : code.indexOf(';', start);
      if (stop < 0 || stop > end) break;
      pattern.lastIndex = stop + 1;
      const delegated = match[3] && arity(match[3], 0);
      const args = match[2]!.split(',').filter(s => s.trim()).map(s => s.trim().split(/\s+/).at(-1)!);
      methods.push({ unit, owner, args, delegated: typeof delegated === 'number' ? delegated : undefined, name: match[1]!, start, end: stop, body: code.slice(start, stop) });
    }
  }
  return methods;
}

// Resolve only literal registrations selected by this command. Unknown
// expressions are not a license to scan unrelated configurations or files.
function manifest(entry: string, argv: readonly string[], files: Map<string, string>) {
  const source = entry.replace(/#[^\n]*|'''[\s\S]*?'''|"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g,
    s => s.startsWith('#') || /^('''|""")/.test(s) ? blank(s) : s);
  const code = source.replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, blank);
  const names = new Map<string, string>();
  for (const match of source.matchAll(/^\s*(\w+)\s*=\s*["']([^"'\n]+)["']/gm)) names.set(match[1]!, match[2]!);
  const lists = new Map<string, string[]>();
  function expression(text: string) {
    const values: string[] = [];
    const token = /\s*(?:list\s*\(\s*(\w+)\s*\)|\[\s*([^\]]*)\]|(\w+))\s*(\+?)/y;
    for (;;) {
      const part = token.exec(text);
      if (!part) return;
      if (part[2] !== undefined) {
        for (const raw of part[2].split(',').map(s => s.trim()).filter(Boolean)) {
          const path = names.get(raw) ?? /^["']([^"']+)["']$/.exec(raw)?.[1];
          if (!path) return;
          values.push(path);
        }
      } else {
        const group = lists.get(part[1] ?? part[3]!);
        if (!group) return;
        values.push(...group);
      }
      if (!part[4] || /^\s*\w+\[["']tests["']\]/.test(text.slice(token.lastIndex))) break;
    }
    return values;
  }
  for (const row of source.matchAll(/^[ \t]*(\w+)\s*=\s*/gm)) {
    const paths = expression(source.slice(row.index + row[0].length));
    if (paths?.length) lists.set(row[1]!, paths);
  }
  const option = /\badd_argument\(\s*["']--group["'][^)]*?default\s*=\s*["']([\w-]+)["']/.exec(source);
  const groupAt = argv.indexOf('--group');
  const selected = groupAt >= 0 ? argv[groupAt + 1] : argv.find(arg => arg.startsWith('--group='))?.slice(8) ?? option?.[1];
  let config = source;
  if (selected || option) {
    if (!selected || !/^[\w-]+$/.test(selected)) return;
    const blocks = [...source.matchAll(new RegExp('["\\x27]' + selected + '["\\x27]\\s*:\\s*\\{', 'g'))];
    if (blocks.length !== 1) return;
    const start = blocks[0]!.index + blocks[0]![0].length - 1;
    const end = close(code, start);
    if (end < 0 || !/\[\s*\w+\.group\s*\]/.test(code)) return;
    config = source.slice(start, end + 1);
  }
  const listAfter = (pattern: RegExp) => {
    const hit = pattern.exec(config);
    return hit && expression(config.slice(hit.index + hit[0].length));
  };
  const tests = listAfter(/(?:["'](?:tests|test_files)["']\s*:|\btest_files\s*=)/);
  const sources = listAfter(/(?:["']src["']\s*:|\b(?:src_files|sources)\s*=)/);
  const registration = /(?:["']entries["']\s*:|\bentries\s*=)\s*\[([^\]]+)\]/.exec(config);
  if (!tests?.length || !sources?.length || !registration || !tests.every(path => files.has(path))) return;
  const types = new Set([...registration[1]!.matchAll(/["'](?:\w+\.)*(\w+)["']\s*(?:\)|,?\s*$)/gm)].map(hit => hit[1]!));
  if (!types.size || !/\bMain\s*\(/.test(source)
    || !/\bfor\b[^\n]*\bin\b[^\n]*(?:entries|classes|types)/i.test(code)
    || !/(?:\+|\{)\s*\w+\s*(?:\+\s*["']|\})\.Run\s*\(\s*\)/.test(source)
    || !/\bsubprocess\.(?:run|Popen|check_call)\s*\(/.test(code)
    || !/\bcsc(?:\.exe)?\b/i.test(source)) return;
  if (selected && (!/\[\s*["']entries["']\s*\]/.test(source) || !/\[\s*["']src["']\s*\]/.test(source)
    || !/\[\s*["']tests["']\s*\]/.test(source))) return;
  const write = /\b(?:write\w*|[\w.]+\.write_text)\s*\(/i.exec(code);
  if (!write) return;
  const after = code.slice(write.index);
  const compile = /\b(?:\w*compile\w*|[\w.]*run\w*|[\w.]+check_call)\s*\([^)]*(?:sources?|paths?|csc|args|arguments)/i.exec(after);
  if (!compile || !/(?:run\w*|[\w.]+check_call)\s*\(\s*\[?\s*\w*(?:exe|binary|output|program)\w*\b/i.test(after.slice(compile.index + compile[0].length))
    || !/(?:\.extend\s*\([^\n]*\btest_files\b|\+\s*(?:\w+\[["']tests["']\]|test_files\b)|\w+\s*=\s*\[[^\]]*for\s+\w+\s+in\s+test_files)/.test(source)
    || /\b(?:if\s+False\s*:|sys\.exit\s*\(\s*0\s*\))/.test(code)) return;
  const sha = fileDigest(tests.map(path => path + '\0' + files.get(path) + '\0').join(''));
  return { types, tests, sha, sources: new Set(sources), paths: new Set([...sources, ...tests]) };
}

function runner(methods: Method[], owner: string, name: string) {
  const wrapper = methods.find(m => m.owner === owner && m.name === name);
  if (!wrapper || wrapper.args.length < 5) return;
  const [, , , expected, actual] = wrapper.args;
  const invoke = new RegExp('\\b(\\w+)\\s*\\(\\s*' + expected + '\\s*,\\s*' + actual + '\\s*\\)').exec(wrapper.body);
  const probe = methods.find(m => m.owner === owner && m.name === invoke?.[1]);
  if (!probe || probe.args.length !== 2) return;
  const [want, callback] = probe.args;
  const observed = new RegExp('\\b(\\w+)\\s*=\\s*' + callback + '\\s*\\(\\s*\\)').exec(probe.body);
  if (!observed) return;
  const compare = /(?:string|String)\.Equals\s*\(\s*([\w.]+)\s*,\s*([\w.]+)\s*,\s*StringComparison\.Ordinal\s*\)/.exec(probe.body);
  if (!compare || compare[1] === compare[2] || compare.index <= observed.index || /\|\|\s*true\b/.test(probe.body)) return;
  const before = probe.body.slice(0, compare.index);
  const tracks = (target: string, variable: string) => target === variable || new RegExp('\\b' + target.replaceAll('.', '\\.')
    + '\\s*=\\s*[^;]*\\b' + variable + '\\b').test(before);
  return tracks(compare[1]!, want!) && tracks(compare[2]!, observed[1]!) ? probe : undefined;
}

// Resolve actual constructed types through factory methods. Keep receiver
// bindings local to this callback and each concrete class's constructor.
function trace(methods: Method[], root: Method, body: string, start: number, calls: Citation[], targets: Citation[], jointUnits?: Unit[]) {
  type Instance = { owner: string; count: number; factories?: Method[] };
  const get = (owner: string, name: string, count: number) => {
    const rows = methods.filter(m => m.owner === owner && m.name === name && m.args.length === count);
    return rows.length === 1 ? rows[0] : undefined;
  };
  const assignments = (source: string) => source.matchAll(/\b(\w+)\s*=(?!=|>)\s*([^;]+)/g);
  const assigned = (owner: string, expr: string, depth: number, scope = ''): Instance | undefined => {
    if (depth > 10) return;
    if (/^\w+$/.test(expr)) {
      const local = [...assignments(scope)].filter(m => m[1] === expr);
      if (local.length !== 1) return;
      return assigned(owner, local[0]![2]!.trim(), depth + 1, scope.slice(0, local[0]!.index));
    }
    const created = /^new\s+(?:\w+\.)*(\w+)\s*\(/.exec(expr);
    const count = arity(expr, expr.indexOf('('));
    if (created) return { owner: created[1]!, count };
    const factory = /^(?:(\w+)\.)?(\w+)\s*\(/.exec(expr);
    if (!factory) return;
    const method = get(factory[1] ?? owner, factory[2]!, count);
    if (!method) return;
    const returns = [...method.body.matchAll(/\breturn\s+([^;]+)/g)];
    if (returns.length > 1) return;
    const result = returns[0];
    const instance = assigned(method.owner, result?.[1]?.trim() ?? method.body.trim(), depth + 1, method.body.slice(0, result?.index));
    if (instance) (instance.factories ??= []).push(method);
    return instance;
  };
  function constructorBody({ owner, count }: Instance) {
    let text = '';
    const seen = new Set<Method>();
    for (let ctor = get(owner, owner, count); ctor && !seen.has(ctor);) {
      seen.add(ctor);
      text = ctor.body + ';' + text;
      if (ctor.delegated === undefined) break;
      ctor = get(owner, owner, ctor.delegated);
    }
    return text;
  }
  // A local joint claim needs an observable effect at the cited module,
  // not just reachability. Propagate evidence through a concrete instance's
  // assigned fields, forwarded arguments, getters and returned temporaries.
  function measured(units: Unit[]) {
    const tainted = new Set<string>();
    const active = new Set<Method>();
    let steps = 0;
    const touches = (m: Method, pos: number, length: number) => targets.some(c =>
      overlap(m.unit, c, { start: pos, end: pos + length }));
    const declared = (type: string, child: Method) => {
      if (!type || !new RegExp('\\bclass\\s+' + child.owner + '\\s*:[^{]*\\b' + type + '\\b').test(child.unit.code)) return false;
      for (const unit of units) {
        const head = new RegExp('\\binterface\\s+' + type + '\\b[^{]*\\{').exec(unit.code);
        if (!head) continue;
        const at = head.index + head[0].length;
        const end = close(unit.code, at - 1);
        const declaration = new RegExp('\\b' + child.name + '\\s*\\([^()]*\\)\\s*;').exec(unit.code.slice(at, end));
        if (declaration && targets.some(c => overlap(unit, c, { start: at + declaration.index,
          end: at + declaration.index + declaration[0].length }))) return true;
      }
      return false;
    };
    function declaredField(instance: Instance, field: string) {
      const matches = units.flatMap(unit => {
        const head = new RegExp('\\b(?:class|struct)\\s+' + instance.owner + '\\b[^{]*\\{').exec(unit.code);
        if (!head) return [];
        const at = head.index + head[0].length;
        const end = close(unit.code, at - 1);
        const declaration = new RegExp('\\b\\w+\\s+' + field + '\\s*;').exec(unit.code.slice(at, end));
        return declaration ? [{ unit, start: at + declaration.index, end: at + declaration.index + declaration[0].length }] : [];
      });
      return matches.length === 1 && targets.some(c => overlap(matches[0]!.unit, c, matches[0]!));
    }
    function follow(m: Method, text: string, at: number, key: string, via: boolean, instance?: Instance, enabled = false): boolean {
      if (++steps > 512 || active.has(m) || active.size > 32 || /\b(?:if|while)\s*\(\s*false\s*\)/.test(text)) return false;
      active.add(m);
      const types = new Map<string, Instance>();
      const local = new Set<string>();
      const declaredTypes = new Map<string, string>();
      for (const hit of assignments(instance ? constructorBody(instance) : '')) {
        const type = assigned(m.owner, hit[2]!, 0);
        if (type) types.set(hit[1]!, type);
      }
      let observed = false;
      for (const row of text.matchAll(/[^;{}]+/g)) {
        const line = row[0];
        const pos = at + row.index;
        const assignment = /(?:(\b\w+)\s+)?(?:this\.)?(\w+)\s*([+*/-]?=)(?!=|>)/.exec(line);
        const field = assignment?.[2];
        const storage = assignment && /(?:^|\W)(\w+)\.\s*$/.exec(line.slice(0, assignment.index))?.[1];
        const record = storage && types.get(storage);
        if (field && assignment) {
          const type = assigned(m.owner, line.slice(assignment.index + assignment[0].length).trim(), 0);
          if (type) types.set(field, type);
          else types.delete(field);
          if (assignment[1]) declaredTypes.set(field, assignment[1]);
        }
        const expr = assignment ? line.slice(assignment.index + assignment[0].length) : line;
        const reads = (s: string) => [...s.matchAll(/\b(?:this\.)?(\w+(?:\.\w+)*)/g)].some(match =>
          local.has(match[1]!.split('.')[0]!) || tainted.has(key + '.' + match[1]));
        let linked = reads(expr);
        for (const item of line.matchAll(/\b(?:this\.)?(?:(\w+)\.)?(\w+)\s*\(/g)) {
          const [, variable, name] = item;
          const receiver = variable ? types.get(variable) : instance;
          if (!receiver || /(?:mock|stub|fake|dummy)/i.test(receiver.owner)) continue;
          const open = item.index + item[0].length - 1;
          const child = get(receiver.owner, name!, arity(line, open));
          if (!child) continue;
          const args = line.slice(open + 1, close(line, open));
          const origin = m === root;
          const invoked = origin ? !!variable && calls.some(c => overlap(m.unit, c, {
            start: pos + item.index, end: pos + open + 1 })) : enabled;
          const factory = receiver.factories?.some(f => touches(f, f.start, f.end - f.start));
          const declaration = variable && declaredTypes.get(variable);
          const cited = origin ? !!factory || !!declaration && declared(declaration, child)
            : via || touches(m, pos + item.index, item[0].length);
          // A call-only wrapper must actually forward a supplied argument.
          if (!origin && child.args.length && m.args.length && !m.args.some(arg => args.split(/\W+/).includes(arg))) continue;
          const read = follow(child, child.body, child.start, variable ? key + '.' + variable : key, cited, receiver, invoked);
          linked ||= read;
        }
        if (field) {
          if (m === root || declaredTypes.has(field)) {
            if (linked) local.add(field);
            else local.delete(field);
            if (m === root && types.has(field)) {
              for (const item of tainted) if (item.startsWith(key + '.' + field + '.')) tainted.delete(item);
            }
          } else {
            const member = [key, storage, field].filter(Boolean).join('.');
            if (linked || enabled && (via || touches(m, pos, line.length) || record && declaredField(record, field))) tainted.add(member);
            else tainted.delete(member);
          }
        }
        if (/\breturn\b/.test(line) && linked) observed = true;
      }
      active.delete(m);
      return observed;
    }
    return follow(root, body, start, 'case', false);
  }
  if (jointUnits) return measured(jointUnits);
  function visit(method: Method, text: string, offset: number, seen: Set<Method>, receiver?: Instance): boolean {
    if (seen.has(method) || seen.size > 32 || /\b(?:if|while)\s*\(\s*false\s*\)/.test(text)) return false;
    seen.add(method);
    if (method !== root && receiver && targets.some(c => overlap(method.unit, c, method))
      && /[=+\-*/<>]|\b(?:return|throw)\b/.test(method.body)) return true;
    const types = new Map<string, Instance>();
    const scope = (receiver ? constructorBody(receiver) : '') + text;
    for (const hit of assignments(scope)) {
      const type = assigned(method.owner, hit[2]!, 0);
      if (type) types.set(hit[1]!, type);
      else types.delete(hit[1]!);
    }
    for (const hit of text.matchAll(/\b(?:this\.)?(?:(\w+)\.)?(\w+)\s*\(/g)) {
      const [, variable, name] = hit;
      const instance = variable ? types.get(variable) : receiver;
      const owner = instance?.owner ?? variable ?? method.owner;
      const child = get(owner, name!, arity(text, hit.index + hit[0].length - 1));
      if (!child || /(?:mock|stub|fake|dummy)/i.test(owner)) continue;
      if (method === root) {
        const begin = offset + hit.index;
        if (!variable || !types.has(variable) || !calls.some(c => overlap(method.unit, c, { start: begin, end: begin + hit[0].length }))) continue;
        // A constant "actual" or a computation on an unrelated object
        // cannot witness an assertion on this instance.
        const tracked = new Set([variable]);
        const mentions = (expr: string) => expr.split(/\W+/).some(word => tracked.has(word));
        for (const row of text.slice(hit.index).matchAll(/\b(\w+)\s*=(?!=|>)\s*([^;]+);/g)) {
          if (mentions(row[2]!)) tracked.add(row[1]!);
          else tracked.delete(row[1]!);
        }
        if (![...text.matchAll(/\breturn\s+([^;]+);/g)].some(row => mentions(row[1]!))) continue;
      }
      if (visit(child, child.body, child.start, seen, instance)) return true;
    }
    return false;
  }
  return visit(root, body, start, new Set());
}

function reachable(methods: Method[], target: Method) {
  const visited = new Set<Method>();
  function walk(m: Method): boolean {
    if (visited.has(m) || visited.size > 256) return false;
    visited.add(m);
    if (target === m) return true;
    for (const call of m.body.matchAll(/\b(?:(\w+)\.)?(\w+)\s*\(/g)) {
      if (call[1] && call[1] !== m.owner && call[1] !== 'this') continue;
      if (methods.some(child => child.owner === m.owner && child.name === call[2] && walk(child))) return true;
    }
    return false;
  }
  return methods.some(m => m.owner === target.owner && m.name === 'Run' && walk(m));
}

function actualCase(method: Method, at: number) {
  const { code, text } = method.unit;
  const stop = close(code, at);
  if (stop < 0 || stop > method.end) return;
  const args: string[] = [];
  let from = at + 1;
  for (let i = from; i < stop; ++i) {
    if ('({['.includes(code[i]!)) {
      const end = close(code, i);
      if (end <= i) return;
      i = end;
    } else if (code[i] === ',') {
      args.push(text.slice(from, i).trim());
      from = i + 1;
    }
  }
  if (args.length !== 4 || !/(?:\(\s*\)\s*=>|delegate\s*(?:\(\s*\))?)\s*\{/.test(code.slice(from, stop))) return;
  const constants = args.map(arg => quoted(arg));
  if (!constants.every(Boolean)) return;
  return { constants, start: from, end: stop, body: code.slice(from, stop) };
}

function fields(line: string) {
  const [status, ...parts] = line.trim().split(/\s+\|\s+/);
  if (!/\bPASS$/.test(status!) || parts.length !== 7) return;
  const values = new Map<string, string>();
  for (const field of parts) {
    const at = field.indexOf('=');
    if (at < 1 || values.has(field.slice(0, at))) return;
    values.set(field.slice(0, at), field.slice(at + 1));
  }
  return values;
}

export function compiledReceipt(entry: string, run: DirectExecutionEvidence, files: Map<string, string>,
  criterion: string, cites: Citation[], targets: Citation[], argv: readonly string[] = []) {
  const prepared = compilation(entry, run, files, argv);
  return !!prepared && matchesCase(prepared, criterion, cites, targets);
}

function compilation(entry: string, run: DirectExecutionEvidence, files: Map<string, string>, argv: readonly string[]) {
  const authorized = new Map(run.inputPaths?.flatMap(path => files.has(path) ? [[path, files.get(path)!] as const] : []));
  const build = manifest(entry, argv, authorized);
  if (!build) return;
  const units = [...authorized].flatMap(([path, text]) => build.paths.has(path) && /\.cs$/i.test(path)
    ? [{ path, text, code: text.replace(literal, blank) }] : []);
  return { ...build, units, methods: units.flatMap(inspect) };
}

function matchesCase(build: NonNullable<ReturnType<typeof compilation>>, criterion: string | undefined,
  cites: Citation[], targets: Citation[]) {
  const { methods } = build;
  const calls = cites.filter(c => c.use === 'call');
  const assertions = cites.filter(c => c.use === 'assertion');
  const lines = cites.filter(c => c.use === 'result' && c.channel === 'stdout').flatMap(c => c.quote.split(/\r?\n/));
  const number = /^AC[-_]?(\d+)$/i.exec(criterion ?? '')?.[1];
  for (const method of methods) {
    if (!calls.some(c => overlap(method.unit, c, method)) || !reachable(methods, method)
      || !build.types.has(method.owner) || !build.tests.includes(method.unit.path)) continue;
    for (const hit of method.body.matchAll(/\b(\w+)\.(\w+)\s*\(/g)) {
      const at = method.start + hit.index;
      const test = actualCase(method, at + hit[0].length - 1);
      if (!test) continue;
      const probe = runner(methods, hit[1]!, hit[2]!);
      if (!probe || !assertions.some(c => overlap(probe.unit, c, probe)
        || overlap(method.unit, c, { start: at, end: test.start }))) continue;
      const [id, source, input, expected] = test.constants;
      const label = /(?:^|[-_])ac[-_]?(\d+)(?:[-_]|$)/i.exec(id!)?.[1];
      if (label && number && Number(label) !== Number(number)) continue;
      const path = method.unit.path;
      const location = source!.slice(path.length + 1);
      if (!source!.startsWith(path + ':') || !/^[1-9]\d*$/.test(location)
        || Number(location) > method.unit.text.split('\n').length) continue;
      if (!trace(methods, method, test.body, test.start, calls, targets, criterion ? undefined : build.units)) continue;
      for (const line of lines) {
        const row = fields(line);
        if (row && row.get('id') === id && row.get('source') === source && row.get('input') === input
          && row.get('expected') === expected && row.get('actual') === expected
          && row.get('sourceSha') === fileDigest(method.unit.text)
          && row.get('testSha') === build.sha) return true;
      }
    }
  }
  return false;
}

type JointCheck = { receiptRule?: 1; proofs: readonly {
  id: string; output?: { stdout: string }; execution?: DirectExecutionEvidence;
}[] };

// Private to the replay of authenticated pages. Never deserialize a verifier's
// detail as a trust decision, and never persist this context in the report.
export type CompiledJointReview = {
  readonly proofId: string;
  readonly argv: readonly string[];
  readonly cites: readonly Citation[];
};

export function localCompiledJoint(rule: DirectJointDeclaration) {
  return rule.entry.endsWith('.py') && rule.modules.length > 0
    && rule.modules.every(mod => !mod.projectId && mod.path.endsWith('.cs'));
}

function atLocation(text: string, cite: Citation) {
  if (cite.index || !Number.isSafeInteger(cite.line) || cite.line < 1 || !Number.isSafeInteger(cite.offset)
    || cite.offset < 0 || cite.quote.trim().length < 4) return false;
  const lines = text.split('\n', cite.line);
  if (lines.length !== cite.line || cite.offset > lines.at(-1)!.length) return false;
  const start = lines.slice(0, -1).reduce((n, row) => n + row.length + 1, cite.offset);
  return text.startsWith(cite.quote, start);
}

// Re-evaluate one measured Case per declared module. The same case can
// witness multiple links only if each cited link is on that execution path.
export function compiledJointDetail(rule: DirectJointDeclaration, files: Map<string, string>,
  check: JointCheck, context: CompiledJointReview) {
  const { cites, proofId, argv } = context;
  if (check.receiptRule !== 1 || !localCompiledJoint(rule) || cites.length !== rule.modules.length * 4) return;
  const matches = check.proofs.filter(proof => proof.id === proofId);
  const run = matches[0]?.execution, output = matches[0]?.output?.stdout;
  if (matches.length !== 1 || !output || run?.status !== 'passed' || run.entry !== rule.entry
    || fileDigest(output) !== run.stdoutDigest || !run.inputPaths?.includes(run.entry)) return;
  const script = files.get(run.entry);
  if (!script) return;
  const byUse = (use: Citation['use']) => cites.filter(c => c.use === use);
  const rows = [];
  const prepared = compilation(script, run, files, argv);
  if (!prepared) return;
  for (const [i, mod] of rule.modules.entries()) {
    const [impl, call, assertion, result] = (['implementation', 'call', 'assertion', 'result'] as const).map(use => byUse(use)[i]);
    if (!impl || !call || !assertion || !result || impl.entry.path !== mod.path
      || !prepared.sources.has(mod.path) || call.quote === assertion.quote
      || result.channel !== 'stdout' || result.entry.source !== 'execution' || result.entry.sha256 !== run.receiptDigest
      || result.entry.issuer?.jobId !== run.jobId || result.entry.issuer.turnId !== run.turnId
      || result.entry.issuer.toolCallId !== run.toolCallId || result.entry.entry !== run.entry
      || !result.entry.items?.includes(rule.criterionId) || !atLocation(output, result)) return;
    for (const cite of [impl, call, assertion]) {
      const path = cite.entry.path, source = path && files.get(path);
      if (!path || !source || !run.inputPaths.includes(path) || cite.entry.source !== 'candidate'
        || !cite.entry.readable || cite.entry.sha256 !== fileDigest(source) || !atLocation(source, cite)) return;
    }
    if (!matchesCase(prepared, undefined, [call, assertion, result], [impl])) return;
    rows.push({ path: mod.path, implementation: impl.quote, call: call.quote, assertion: assertion.quote, output: result.quote });
  }
  return JSON.stringify(rows);
}

export function replayCompiledJoint(rule: DirectJointDeclaration, files: readonly DirectCandidateEvidence[],
  detail: string, check: JointCheck, context: CompiledJointReview): boolean {
  const readable = new Map<string, string>();
  for (const file of files) {
    if (file.text === undefined || file.textOmission) continue;
    if (readable.has(file.path) || file.text.includes('\0') || file.size !== Buffer.byteLength(file.text)
      || fileDigest(file.text) !== file.sha256) return false;
    readable.set(file.path, file.text);
  }
  return !!detail && detail === compiledJointDetail(rule, readable, check, context);
}
