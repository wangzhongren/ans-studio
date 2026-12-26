import type { VerifierReviewFeedback } from '../../src/model/runtime.ts';
import { mainLocale } from './i18n.ts';
import text from './direct-delivery-feedback.json' with { type: 'json' };

export type FeedbackReason = Exclude<keyof typeof text['en-US'], 'retry'>;

// Never interpolate a submitted ID, path, raw argument or source text.
// Only signed numeric bounds and names from the fixed use vocabulary qualify.
export function rejectSubmission(field: string, reason: FeedbackReason, range = ''): never {
  const copy = text[mainLocale()];
  const [problem, action] = copy[reason];
  const kind = !field.startsWith('refs') ? 'submission'
    : field === 'refs' || field.includes(',') ? 'combination' : 'reference';
  const issue: VerifierReviewFeedback = { kind, field, reason: problem!,
    action: action!.replace('{range}', range) + ' ' + copy.retry };
  throw Object.assign(new Error(JSON.stringify(issue)), { issue });
}
