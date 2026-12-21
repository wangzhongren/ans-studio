import type { DirectWorkerTestInput } from "../../model/runtime.ts";

const relative = (value: string) => value.replaceAll("\\", "/").replace(/^\.\//, "");
const unsupported = { error: "无法确定 unittest 入口。请显式指定一个已授权 .py 文件，或按默认模式 discover -s 相对目录，可加 -v。" };

/** Resolve against the entire sealed input tree before applying the test scope.
 * Filtering to owned files first would conceal other scripts Python can import. */
export function directUnittestEntry(args: readonly string[], inputs: readonly DirectWorkerTestInput[]) {
  if (args[0] !== "-m" || args[1] !== "unittest") return unsupported;
  if (inputs.some(({ path }) => /(?:^|\/)(?:unittest(?:\/|\.py[co]?$)|(?:sitecustomize|usercustomize)\.py[co]?$)/i.test(path)))
    return { error: "工单副本含 unittest 或启动模块覆盖，无法确认标准测试入口。" };
  const discover = args[2] === "discover";
  let target: string | undefined;
  let verbose = false;
  for (let i = discover ? 3 : 2; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "-v" && !verbose) { verbose = true; continue; }
    if (target !== undefined || (discover ? arg !== "-s" : arg.startsWith("-"))) return unsupported;
    target = discover ? args[++i] : arg;
    if (!target || target.startsWith("-")) return unsupported;
  }
  if (!target) return unsupported;
  const name = relative(target);
  if (!discover) {
    if (!name.endsWith(".py") || !inputs.some(file => file.path === name)) return unsupported;
    return { path: name, discover };
  }
  const directory = name.replace(/\/$/, "");
  if (!directory.split("/").every(part => /^[\w-]+$/.test(part))) return unsupported;
  const prefix = directory + "/";
  const under = inputs.filter(file => file.path.startsWith(prefix));
  const matches = under.filter(file => /(?:^|\/)test[^/]*\.py$/i.test(file.path));
  const entry = matches[0]?.path;
  if (!entry || matches.length !== 1 || !/^test\w*\.py$/.test(entry.slice(prefix.length))
    || under.some(file => /(?:^|\/)__init__\.py$|\.py[co]$/i.test(file.path)))
    return { error: "默认发现目录没有唯一且可核实的测试脚本，请改用显式入口。" };
  return { path: entry, discover };
}
