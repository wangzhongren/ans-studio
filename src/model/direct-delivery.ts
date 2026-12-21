import type { DurableExecutionContract, DurableResult } from './durable-workflow.ts';
import type { DirectCommandArtifact, DirectWorkerTestInput, ImplementationSelfTestObservation, ProjectDependencyReceipt, PromptImage, RuntimeKind, VerifierSessionBinding, VerifierToolArgs } from './runtime.ts';

export type DirectInput = { id: string; text: string; images?: readonly PromptImage[] };
export type DirectSelfTestProfile = 'worker-test/v1';
export type DirectJointModule = { path: string; projectId?: string; taskId?: string };
export type DirectJointDeclaration = {
  criterionId: string; workItemId: string; entry: string; modules: readonly DirectJointModule[];
};
export type DirectJointSource = {
  path: string; projectId: string; taskId: string; identity: string; revisionId?: string;
  contractDigest: string; candidateId: string; status: 'candidate' | 'delivered'; sha256: string;
  authorizationDigest: string; sharedContract: { contractId: string; version: string; digest: string };
};
export type DirectSelfTest = ImplementationSelfTestObservation & {
  /** Application binding. Inputs remain the unmodified shell observation, including external files. */
  joint?: { sources: readonly DirectJointSource[]; criterionIds: readonly string[]; digest: string };
  inputPath: string;
  inputSha256: string;
  profile?: DirectSelfTestProfile;
  inputs?: readonly DirectWorkerTestInput[];
  /** Approved project entries captured by the application. Empty for command receipts without a bound test input. */
  commandEvidence?: { entries: readonly DirectWorkerTestInput[]; artifacts?: readonly DirectCommandArtifact[] };
};
export type DirectPlanDiagnostic = { field: string; message: string };
export type DirectPlanDraftFailure = { attempt: number; sha256: string; text?: string; issues: readonly DirectPlanDiagnostic[] };
/** Application-supplied digest over the actual delivered ranges and their locators. */
export type DirectSessionSubmission = VerifierToolArgs['verify_submit'] & { basisDigest: string };
/** Untrusted locators. Only the application may associate a verified execution proof. */
export type DirectWorkerEvidence = {
  id: string; detail: string;
  files: { use: 'implementation' | 'assertion' | 'call' | 'evidence'; path: string; line: number; end: number; module?: string }[];
  runs: { entry: string; channel: 'stdout' | 'stderr'; text: string; proofId?: string }[];
  gaps?: string[];
};
export type DirectReviewPackage = {
  id: string; digest: string; bytes: number; attempt: number; delivered: boolean;
  turnId?: string; requestId?: string; callId?: string;
};
export type DirectReviewStop = 'runtime' | 'timeout' | 'budget' | 'input' | 'tools' | 'delivery' | 'canceled' | 'revoked' | 'stale' | 'blocked';
export type DirectReviewBudget = { bytes: number; lookups: number; calls: number; stalled: number };
/** Shared part of the sealed exploration. The host also retains private calls and replayable references. */
export type DirectReviewProgress = {
  version: 3; attempt: number; deadline: number; fingerprint: string; binding: VerifierSessionBinding; seal: string;
  submissions: DirectSessionSubmission[]; rows: DirectVerification['rows']; pending: string[]; summary?: string;
  packages: DirectReviewPackage[]; budgets: Record<string, DirectReviewBudget>; reused?: string[];
  stop?: DirectReviewStop; safeToRetry?: true; blocked?: { id: string; detail: string };
};
export type DirectExecutionEvidence = {
  jobId: string; turnId: string; toolCallId: string; entry: string;
  receiptDigest: string; stdoutDigest: string; stderrDigest: string;
  derived?: { channel: 'stderr' | 'stdout'; line: number; end: number; sha256: string };
};
/** One additional attempt for a sealed first v2 session stopped by the old cumulative read limit.
 * Preserve the complete private session for replay, separately from the original v1 migration. */
export type DirectVerifierReadRetry = {
  version: 1; taskId: string; revisionId: string | null; jobId: string; candidateId: string;
  attempt: number; approvalId: string; seal: string; previous: unknown; turnId?: string;
  /** Assigned once by the host in the claim transaction, before opening the new session. */
  deadline?: number;
};
/** The separate ID correction preserves both older grants and their failed attempts. */
export type DirectVerifierIdRetry = DirectVerifierReadRetry & { historyDigest: string };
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
  verificationDraft?: { basis: string; rows: DirectVerification['rows'] };
  verificationVersion?: 2 | 3;
  reviewDeadline?: number;
  verifierReviewRetry?: { approvalId: string; previous: DirectReviewProgress };
  verifierMigration?: { version: 2; approvalId: string; attempt: number; fingerprint: string; legacy: unknown };
  verifierReadRetry?: DirectVerifierReadRetry;
  verifierIdRetry?: DirectVerifierIdRetry;
  verificationRecovery?: { sourceJobId: string; report: DirectVerification;
    dependencyEvidence?: { reason: 'dependency-provenance'; basis: string } };
  contractDigest?: string;
  detail?: string;
  itemId?: string;
  itemIds?: string[];
  instructions?: string;
  baseId?: string;
  workerIds?: string[];
  binding?: DirectFileBinding;
  workerReceipt?: DirectFileWorkerReceipt;
  evidence?: DirectWorkerEvidence[];
  writes?: { id: string; path: string; digest: string; outcome?: string }[];
  tests?: DirectSelfTest[];
  dependencyInstalls?: ProjectDependencyReceipt[];
  dependencyFailures?: { manager: string; turnId: string; toolCallId: string; message: string;
    resolvedBy?: { turnId: string; toolCallId: string } }[];
  sent?: boolean;
  turnId?: string;
  response?: string;
  evidenceOnly?: boolean;
  testPaths?: string[];
};

export const DIRECT_EXECUTION_JOB_KINDS: readonly DirectJob['kind'][] = ['baseline', 'assignment', 'integration', 'delivery'];

export type DirectFileSnapshot = { id: string; operationId: string; files: readonly { path: string; sha256: string; size: number }[] };
export type DirectCandidateEvidence = DirectFileSnapshot['files'][number] & {
  text?: string;
  textOmission?: 'file-limit' | 'request-limit' | 'not-utf8';
  textExcerpts?: readonly { fromByte: number; toByte: number; text: string }[];
};
export type DirectFileBinding = { projectRoot: string; deliveryId: string; operationId: string; taskId: string;
  workspaceRoot: string; baseId: string; paths: readonly string[] };
export type DirectFileChange = { path: string; before: string | null; after: string | null };
export type DirectFileWorkerReceipt = { binding: DirectFileBinding; id: string; changes: readonly DirectFileChange[] };
export type DirectFileDeliverySnapshot = { baselineId: string; candidateId: string; digest: string; changes: readonly DirectFileChange[] };

export type DirectVerification = {
  session?: { version: 2 | 3; submissions: DirectSessionSubmission[] };
  candidate: string;
  summary: string;
  rows: { id: string; status: 'pass' | 'defect' | 'missing'; detail: string; evidence?: string[]; retestPaths?: string[]; repairPaths?: string[] }[];
};

export type DirectRepairTarget = { itemId: string; mode: 'write' | 'syntax' | 'self-test' | 'test-write'; paths: string[];
  criteria: { id: string; detail: string }[]; artifactPaths?: readonly string[] };
export type DirectRepairPlan = {
  contractDigest: string;
  revisionId?: string;
  decisionId: string;
  waves: DirectRepairTarget[][];
  waveIndex: number;
  active?: { assignmentId: string; workerIds: string[]; integrationId?: string };
  detail?: string;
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
    | 'decision-customer' | 'decision-delegated' | 'decision-mcp' | 'delivered' | 'closed';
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
  verificationVersion?: 3;
  sharedContract?: DirectJointSource['sharedContract'];
  id: string;
  requestId: string;
  projectRoot: string;
  identity: string;
  runtime: RuntimeKind;
  selfTestProfile?: DirectSelfTestProfile;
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
  decisions: { id: string; option: string; label?: string; detail?: string; at: string; actor: 'customer' | 'delegated' | 'mcp';
    verifierReadRetry?: { jobId: string; seal: string };
    verifierReviewRetry?: { jobId: string; seal: string };
    verifierIdRetry?: { jobId: string; seal: string } }[];
  approval?: DirectApproval;
  draft?: { contract: DurableExecutionContract; digest: string };
  contract?: DirectContract;
  approvedRoleRoster?: DirectRoleRoster;
  base?: DirectFileSnapshot;
  integrated?: { snapshot: DirectFileSnapshot; itemIds: string[] };
  superseded?: { contract: NonNullable<DirectDelivery['contract']>; verification?: DirectVerification; candidateId?: string;
    publication?: DirectDelivery['publication']; acceptedMissing?: DirectDelivery['acceptedMissing'] }[];
  verification?: DirectVerification;
  verificationEvidence?: { contractDigest: string; fingerprints: Record<string, string>; rows: DirectVerification['rows'];
    session?: DirectVerification['session'] };
  repairPlan?: DirectRepairPlan;
  repairAttempts?: { revisionId?: string; contractDigest: string; criterionId: string; fingerprint: string; mode: 'repair' | 'investigate' }[];
  publication?: { snapshot: DirectFileDeliverySnapshot; reportDigest: string; digest: string; decisionId?: string; artifacts?: readonly DirectCommandArtifact[] };
  acceptedMissing?: { candidate: string; approvalId: string; ids: string[] };
  receipt?: { digest: string; summary: string; files: readonly string[] };
  closed?: 'canceled' | 'delivered';
};

export type DirectDeliveryPlanning = {
  jobId?: string;
  status: 'queued' | 'drafting' | 'correcting' | 'awaiting-approval' | 'complete' | 'attention';
  correctionCount: number;
  issue?: { kind: 'format' | 'interrupted' | 'failed'; fields?: readonly string[] };
  contract?: {
    digest: string;
    objectives: readonly string[];
    workItems: readonly { id: string; roleId: string; dependsOn: readonly string[] }[];
    acceptance: readonly { id: string; behavior: string }[];
  };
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
    retryable?: boolean; paths?: readonly string[]; result?: string; revisionInputId?: string | null;
  })[];
  activeWorkers: readonly Pick<DirectJob, 'id' | 'role'>[];
  rolesActivity?: { planning: boolean; execution: boolean; verification: boolean };
  planning?: DirectDeliveryPlanning;
  chatInitialPlanning?: DirectDeliveryPlanning | null;
  activity?: readonly DirectDeliveryActivity[];
  verification?: DirectVerificationView;
  chatVerification?: readonly (DirectVerificationView & { revisionInputId?: string | null })[];
  approval?: DirectApproval;
  receipt?: DirectDelivery['receipt'];
  receiptRevisionInputId?: string | null;
  lastDecision?: { id: string; actor: DirectDelivery['decisions'][number]['actor']; label: string; detail?: string };
  canStart: boolean;
};
export type DirectDeliveryResult = DurableResult<DirectDeliveryView | null>;
