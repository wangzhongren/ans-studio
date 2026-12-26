import { VERIFIER_REVIEW_TOOL_NAMES, type VerifierSessionBinding } from "../../model/runtime.ts";

/** Only a flat attempt identity may travel on the private event channel. */
export function isVerifierSessionBinding(value: unknown): value is VerifierSessionBinding {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const binding = value as Partial<VerifierSessionBinding>;
  const id = (field: unknown) => typeof field === "string" && !!field.trim();
  const fields = Object.keys(binding);
  const grouped = binding.rule === 3;
  const ack = Object.hasOwn(binding, "ackRule");
  const receipts = Object.hasOwn(binding, "receiptRule");
  const feedback = Object.hasOwn(binding, "feedbackRule");
  if (ack && (!grouped || binding.ackRule !== 1)) return false;
  if (receipts && (!ack || binding.receiptRule !== 1)) return false;
  if (feedback && (!receipts || binding.feedbackRule !== 1)) return false;
  if (grouped && (binding.version !== 3 || !id(binding.teamId) || !id(binding.contractDigest))) return false;
  return fields.length === (grouped ? 10 : 7) + Number(ack) + Number(receipts) + Number(feedback)
    && (binding.version === 2 || binding.version === 3)
    && id(binding.projectId) && id(binding.taskId) && (binding.revisionId === null || id(binding.revisionId))
    && id(binding.candidateId) && id(binding.jobId)
    && Number.isSafeInteger(binding.attempt) && Number(binding.attempt) > 0;
}

/** Canonical JSON for equality within one turn. Never put the returned text in events or storage. */
export function verifierCallPayload(name: string, args: unknown): string | undefined {
  try {
    return JSON.stringify([name, args], (_, value) => {
      if (value === null || typeof value === "string" || typeof value === "boolean"
        || Number.isFinite(value) || Array.isArray(value)) return value;
      if (typeof value !== "object") throw new TypeError("Non-JSON verifier argument");
      return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
    });
  } catch {
    return undefined;
  }
}

export function verifierReviewCategory(name: string) {
  if (name === "verify_submit") return "submit";
  if (VERIFIER_REVIEW_TOOL_NAMES.some(tool => tool === name)) return "lookup";
  return "other";
}
