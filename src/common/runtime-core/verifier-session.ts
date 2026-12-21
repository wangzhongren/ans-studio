import { VERIFIER_REVIEW_TOOL_NAMES, type VerifierSessionBinding } from "../../model/runtime.ts";

/** Only a flat attempt identity may travel on the private event channel. */
export function isVerifierSessionBinding(value: unknown): value is VerifierSessionBinding {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const binding = value as Partial<VerifierSessionBinding>;
  const id = (field: unknown) => typeof field === "string" && !!field.trim();
  return Object.keys(binding).length === 7 && (binding.version === 2 || binding.version === 3)
    && id(binding.projectId) && id(binding.taskId) && (binding.revisionId === null || id(binding.revisionId))
    && id(binding.candidateId) && id(binding.jobId)
    && Number.isSafeInteger(binding.attempt) && Number(binding.attempt) > 0;
}

export function verifierReviewCategory(name: string) {
  if (name === "verify_submit") return "submit";
  if (VERIFIER_REVIEW_TOOL_NAMES.some(tool => tool === name)) return "lookup";
  return "other";
}
