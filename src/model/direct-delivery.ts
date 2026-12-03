import type { RuntimeKind } from '../common/shared/runtime-shared.ts';
import type { DurableExecutionContract, DurableResult } from './durable-workflow.ts';
import type { PromptImage, ImplementationSelfTestObservation } from './runtime.ts';

export type DirectInput = { id: string; text: string; images?: readonly PromptImage[] };
export type DirectSelfTest = ImplementationSelfTestObservation & { inputPath: string; inputSha256: string };
export type DirectPlanDiagnostic = { field: string; message: string };
export type DirectPlanDraftFailure = { attempt: number; sha256: string; text?: string; issues: readonly DirectPlanDiagnostic[] };
export type DirectJob = {
  id: string;
  kind: 'planning' | 'baseline' | 'assignment' | 'worker' | 'integration' | 'verification' | 'delivery';
  role: string;
  title: string;
  status: 'queued' | 'active' | 'done' | 'attention';
  attempt: number;
  lease?: string;
  failures?: { attempt: number; detail: string; at: string }[];
  revisionId?: string;
  changeId?: string;
  corrections?: number;
  failedPlans?: DirectPlanDraftFailure[];
  recoveredPlan?: boolean;
  contractDigest?: string;
  detail?: string;
  itemId?: string;
  itemIds?: string[];
  instructions?: string;
  baseId?: string;
  workerIds?: string[];
  binding?: DirectFileBinding;
  workerReceipt?: DirectFileWorkerReceipt;
  writes?: { id: string; path: string; digest: string; outcome?: string }[];
  tests?: DirectSelfTest[];
  sent?: boolean;
  turnId?: string;
  response?: string;
  evidenceOnly?: boolean;
  testPaths?: string[];
};

export const DIRECT_EXECUTION_JOB_KINDS: readonly DirectJob['kind'][] = ['baseline', 'assignment', 'integration', 'delivery'];

export type DirectFileSnapshot = { id: string; operationId: string; files: readonly { path: string; sha256: string; size: number }[] };
export type DirectFileBinding = { projectRoot: string; deliveryId: string; operationId: string; taskId: string;
  workspaceRoot: string; baseId: string; paths: readonly string[] };
export type DirectFileChange = { path: string; before: string | null; after: string | null };
export type DirectFileWorkerReceipt = { binding: DirectFileBinding; id: string; changes: readonly DirectFileChange[] };
export type DirectFileDeliverySnapshot = { baselineId: string; candidateId: string; digest: string; changes: readonly DirectFileChange[] };

export type DirectVerification = {
  candidate: string;
  summary: string;
  rows: { id: string; status: 'pass' | 'defect' | 'missing'; detail: string; evidence?: string[]; retestPaths?: string[] }[];
};

type DirectVerificationView = Pick<DirectVerification, 'candidate' | 'summary'> & {
  rows: readonly (Pick<DirectVerification['rows'][number], 'id' | 'status' | 'detail'> & { behavior: string; acceptedMissing?: true })[];
};

export type DirectApproval = {
  id: string;
  kind: 'contract' | 'delivery' | 'issue' | 'change';
  summary: string;
  details?: string;
  options: { id: string; label: string; requiresDetail?: boolean }[];
  jobId?: string;
  recommendedOption?: string;
};

export type DirectDeliveryActivity = {
  id: string;
  kind: 'planning-started' | 'planning-completed' | 'worker-assigned' | 'worker-reported'
    | 'verification-started' | 'verification-passed' | 'verification-attention' | 'contract-approval' | 'delivery-approval' | 'issue'
    | 'decision-customer' | 'decision-delegated' | 'delivered' | 'closed';
  role?: string;
};

export type DirectRoleRoster = {
  roles: DurableExecutionContract['roles'];
  source: { deliveryId: string; contractDigest: string; decisionId: string };
};

type DirectChangeProposal = { contract: DurableExecutionContract; digest: string; summary: string; affectedItemIds: string[]; requiresApproval: boolean };
export type DirectChangeReview = { kind: 'answer' | 'clarify'; text: string }
  | { kind: 'change'; summary: string; draft: { contract: DurableExecutionContract; digest: string }; affectedItemIds: string[] };
export type DirectChangeMessage = {
  id: string;
  kind: 'input' | 'answer' | 'clarification' | 'proposal' | 'notice';
  text: string;
  inputId?: string;
  approvalId?: string;
};
export type DirectChange = {
  id: string;
  status: 'reviewing' | 'clarifying' | 'awaiting-approval' | 'applying';
  parentDigest: string;
  input: DirectInput;
  context?: DirectInput[];
  jobId: string;
  proposal?: DirectChangeProposal;
  suspendedApproval?: DirectApproval;
  decisionId?: string;
  retried?: boolean;
};

type DirectContract = { value: DurableExecutionContract; digest: string;
  reusedScope?: { parentDigest: string; signature?: { decisionId: string; digest: string } } } & (
  { decisionId: string; roleReuse?: never }
  | { decisionId?: never; roleReuse: DirectRoleRoster['source'] & { rosterDigest: string } }
);

export type DirectDelivery = {
  id: string;
  requestId: string;
  projectRoot: string;
  identity: string;
  runtime: RuntimeKind;
  inputs: DirectInput[];
  changeInputs?: DirectInput[];
  changeMessages?: DirectChangeMessage[];
  queuedChangeInputs?: string[];
  change?: DirectChange;
  changeHistory?: (DirectChange & { outcome: 'answered' | 'kept' | 'applied'; retainedItemIds?: readonly string[] })[];
  revisionId?: string;
  retainedWorkerJobIds?: readonly string[];
  jobs: DirectJob[];
  activity?: DirectDeliveryActivity[];
  decisions: { id: string; option: string; label?: string; detail?: string; at: string; actor: 'customer' | 'delegated' }[];
  approval?: DirectApproval;
  draft?: { contract: DurableExecutionContract; digest: string };
  contract?: DirectContract;
  approvedRoleRoster?: DirectRoleRoster;
  base?: DirectFileSnapshot;
  integrated?: { snapshot: DirectFileSnapshot; itemIds: string[] };
  superseded?: { contract: NonNullable<DirectDelivery['contract']>; verification?: DirectVerification; candidateId?: string;
    publication?: DirectDelivery['publication']; acceptedMissing?: DirectDelivery['acceptedMissing'] }[];
  verification?: DirectVerification;
  publication?: { snapshot: DirectFileDeliverySnapshot; reportDigest: string; digest: string; decisionId?: string };
  acceptedMissing?: { candidate: string; approvalId: string; ids: string[] };
  receipt?: { digest: string; summary: string; files: readonly string[] };
  closed?: 'canceled' | 'delivered';
};

export type DirectDeliveryView = {
  id: string;
  requirement: string;
  runtime: RuntimeKind;
  inputs: { id: string; text: string }[];
  changeMessages?: readonly DirectChangeMessage[];
  change?: { id: string; status: DirectChange['status']; publicationHeld: boolean; summary?: string;
    affectedItemIds?: readonly string[]; retainedItemIds?: readonly string[] };
  summary?: string;
  jobs: (Pick<DirectJob, 'id' | 'kind' | 'role' | 'title' | 'status' | 'detail'> & {
    retryable?: boolean; paths?: readonly string[]; result?: string;
  })[];
  activeWorkers: readonly Pick<DirectJob, 'id' | 'role'>[];
  rolesActivity?: { planning: boolean; execution: boolean; verification: boolean };
  activity?: readonly DirectDeliveryActivity[];
  verification?: DirectVerificationView;
  approval?: DirectApproval;
  receipt?: DirectDelivery['receipt'];
  lastDecision?: { id: string; actor: 'customer' | 'delegated'; label: string; detail?: string };
  canStart: boolean;
};
export type DirectDeliveryResult = DurableResult<DirectDeliveryView | null>;
