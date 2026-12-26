import type { VerifierReviewFeedback, VerifierReviewRejectionCode } from "../../model/runtime.ts";

type Issue = { code: string; path: readonly PropertyKey[] };

/** Only schema-owned field names and numeric positions may cross the tool boundary.
 * Never forward the SDK error, an unknown key, a supplied value or a guessed page range. */
export function verifierArgumentFeedback(name: string, code: VerifierReviewRejectionCode, issue?: Issue): VerifierReviewFeedback {
  function correction(field: string, reason: string, action: string): VerifierReviewFeedback {
    return { kind: "arguments", field, reason, action: action + " 修正后用新调用号重试。 Retry with a new call ID." };
  }
  if (code === "unavailable-tool")
    return correction("tool", "该工具不可用。 This tool is unavailable.", "使用已声明的验收工具。 Use a declared review tool.");
  if (code === "invalid-call")
    return correction("call", "工具调用格式无效。 Invalid tool call.", "核对工具名和调用号。 Check the tool name and call ID.");
  const [field, index, member] = issue?.path ?? [];
  const indexed = typeof index === "number" && Number.isSafeInteger(index) && index >= 0;
  if (issue?.code === "unrecognized_keys")
    return correction(field === "refs" && indexed ? `refs[${index}]` : "arguments",
      "含未声明的字段。 Unexpected field.", "只保留声明中的字段。 Remove undeclared fields.");
  const line = (path: string) => correction(path, "行号必须是正整数。 A line number must be a positive integer.",
    "行号从 1 起，包含结束行。 Count from line 1 and include the final line.");
  const offset = (path: string) => correction(path, "偏移必须是非负整数。 Offset must be a nonnegative integer.",
    "从 0 起按 UTF-16 代码单元计。 Count UTF-16 code units from 0.");
  if (field === "refs") {
    if (!indexed) return correction("refs", "缺少引用数组或格式不符。 Missing or invalid reference array.",
      "使用引用对象数组。 Provide an array of reference objects.");
    const path = `refs[${index}]`;
    switch (member) {
      case "id": return correction(path + ".id", "缺少有效引用标识。 Missing or invalid reference ID.",
        "填写当前项已签收页的非空 ref。 Use a nonempty ref from a confirmed page for this criterion.");
      case "use": return correction(path + ".use", "引用用途缺失或无效。 Missing or invalid reference use.",
        "按证据用途选择。 Choose the matching use from implementation, assertion, result, call, evidence.");
      case "line": case "end": return line(path + "." + member);
      case "offset": return offset(path + ".offset");
      case "length": return correction(path + ".length", "长度必须是正整数。 Length must be a positive integer.",
        "按 UTF-16 代码单元计，保留完整字符。 Count UTF-16 code units without splitting a character.");
      default: return correction(path, "该项不是有效的引用对象。 Invalid reference object.",
        "提供含 id 和 use 的对象。 Supply an object with id and use.");
    }
  }
  switch (field) {
    case "status": return correction("status", "缺少有效判断。 Missing or invalid status.",
      "按判断选择。 Choose pass, missing, defect or blocked.");
    case "detail": return correction("detail", "缺少有效说明。 Missing or invalid detail.",
      "用非空文字说明依据。 Explain the basis in nonempty text.");
    case "repairPaths": return correction(indexed ? `repairPaths[${index}]` : "repairPaths",
      "修复路径格式无效。 Invalid repair paths.", "使用非空路径字符串数组。 Supply an array of nonempty path strings.");
    case "id": return correction("id", "材料编号缺失或无效。 Missing or invalid material ID.",
      name === "verify_list" ? "目录使用 index。 Use index for the catalog."
        : "使用本项已发的材料编号。 Use an issued material ID for this criterion.");
    case "query": return correction("query", "搜索词缺失或无效。 Missing or invalid query.",
      "提供非空搜索文字。 Supply nonempty search text.");
    case "channel": return correction("channel", "通道缺失或无效。 Missing or invalid channel.",
      "选择输出通道。 Choose stdout or stderr.");
    case "offset": return offset("offset");
    case "line": case "end": return line(field);
    default: return correction("arguments", "工具参数格式无效。 Invalid tool arguments.",
      "对照声明提交参数对象。 Supply an object matching the declared schema.");
  }
}
