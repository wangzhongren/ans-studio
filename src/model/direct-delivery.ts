import type { DurableExecutionContract, DurableExecutionContractReviewMode, DurableExecutionContractReviewRisk, DurableResult } from './durable-workflow.ts';
import type { RuntimeModelFailure } from './runtime.ts';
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
  turnId?: string; requestId?: string; callId?: string; sessionId?: string;
};
/** A replacement attempt starts with the old counters, never with the old grants. */
export type DirectReviewAck = { ackRule: 1; seal: string; authorizationDigest: string };
export type DirectReviewAckTurn = {
  sessionId: string; id: string; turnId: string; digest: string; confirmed: boolean;
  closed?: true; isolated?: true; empty?: true; followup?: string; followupBytes?: number;
};
export type DirectReviewAckCall = {
  id: string; turnId: string; callId: string; digest: string; category: 'submit' | 'lookup' | 'other';
  requestId?: string; result?: string; message?: string; ok?: boolean; delivered?: boolean; code?: string;
  page?: { request: { op: string; items: readonly string[] } };
  /** Input charged once. deliveredAfter is the number of calls observed when this result was acknowledged. */
  bytes: number; waitingFor?: { requestId: string; callId: string }; argumentDigest?: string;
  deliveredAfter?: number; voided?: true; progressAt?: number;
  /** Exact preflight reply. Application rejections keep their original message instead. */
  feedback?: string; feedbackDigest?: string;
};
export type DirectReviewStop = 'runtime' | 'timeout' | 'budget' | 'input' | 'tools' | 'delivery' | 'canceled' | 'revoked' | 'stale' | 'blocked';
export type DirectReviewBudget = { bytes: number; lookups: number; calls: number; stalled: number };
/** Replayed from the first sealed journal. This carries no page references or grants. */
export type DirectReviewRecount = {
  rule: 2; seal: string; fingerprint: string; id: string; budgets: Record<string, DirectReviewBudget>;
};
export type DirectReceiptReview = { receiptRule: 1; seal: string; authorizationDigest: string; basisDigest: string };
export type DirectFeedbackReview = Omit<DirectReceiptReview, 'receiptRule'> & { feedbackRule: 1 };
export type DirectReviewOffer = { label: string } & (
  { recount: DirectReviewRecount; binding?: never; ack?: never; receipt?: never; feedback?: never }
  | { binding: { rule: 3; seal: string; previousSeal: string; authorizationDigest: string }; recount?: never; ack?: never; receipt?: never; feedback?: never }
  | { ack: DirectReviewAck; binding?: never; recount?: never; receipt?: never; feedback?: never }
  | { receipt: DirectReceiptReview; binding?: never; recount?: never; ack?: never; feedback?: never }
  | { feedback: DirectFeedbackReview; binding?: never; recount?: never; ack?: never; receipt?: never }
);
export type DirectPlanningBranch = {
  id: string; question: string; status: 'queued' | 'active' | 'done' | 'failed';
  startedAt?: number; endedAt?: number; turnId?: string; response?: string; detail?: string;
};
export type DirectPlanningRound = { inputDigest: string; deadline: number; branches: DirectPlanningBranch[]; seal: string };
/** Shared part of the sealed exploration. The host also retains private calls and replayable references. */
export type DirectReviewProgress = {
  /** Absent on the original count-limited v3 journals. */
  rule?: 2 | 3;
  ackRule?: 1;
  /** Only team journals have clocks. Zero deadline denotes no overall cutoff. */
  receiptRule?: 1;
  feedbackRule?: 1;
  startedAt?: number;
  progressAt?: number;
  /** Only the aggregate has children. Each child is a separately sealed host journal. */
  teams?: DirectReviewProgress[];
  version: 3; attempt: number; deadline: number; fingerprint: string; binding: VerifierSessionBinding; seal: string;
  submissions: DirectSessionSubmission[]; rows: DirectVerification['rows']; pending: string[]; summary?: string;
  packages: DirectReviewPackage[]; budgets: Record<string, DirectReviewBudget>; reused?: string[];
  stop?: DirectReviewStop; safeToRetry?: true; blocked?: { id: string; detail: string };
};
export type DirectExecutionEvidence = {
  jobId: string; turnId: string; toolCallId: string; entry: string;
  itemId?: string; roleId?: string; inputPaths?: string[]; status?: 'passed' | 'failed' | 'superseded';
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
/** Only material actually sent to execution. Lines are inclusive and one-based. */
export type DirectExecutionRange = {
  id: string; criterionId: string; use: 'implementation' | 'assertion' | 'call' | 'evidence' | 'result';
  path: string; line: number; end: number; sha256: string; proofId?: string; channel?: 'stdout' | 'stderr';
};
export type DirectExecutionNote = { id: string; detail: string; refs: string[] };
export type DirectExecutionBatch = {
  turnId: string; promptDigest: string; responseDigest: string; items: string[];
  ranges: DirectExecutionRange[]; notes: DirectExecutionNote[];
};
export type DirectExecutionProgress = {
  version: 1; seal: string; batches: DirectExecutionBatch[];
  rows: DirectVerification['rows']; fingerprints: Record<string, string>;
};
export type DirectJob = {
  executionRule?: 1;
  executionSeal?: string;
  executionProgress?: DirectExecutionProgress;
  reviewRule?: 3;
  ackRule?: 1;
  receiptRule?: 1;
  feedbackRule?: 1;
  receiptSourceId?: string;
  receiptReplacementId?: string;
  planningRound?: DirectPlanningRound;
  reviewSourceId?: string;
  reviewReplacementId?: string;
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
  verifierReviewRetry?: { approvalId: string; previous: DirectReviewProgress; recount?: DirectReviewRecount; ack?: DirectReviewAck; feedback?: DirectFeedbackReview };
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
  execution?: { version: 1; judge: 'convener'; jobId: string; contractDigest: string; revisionId: string | null; seal: string };
  session?: { version: 2 | 3; submissions: DirectSessionSubmission[];
    teams?: { id: string; seal: string; criterionIds: string[]; reused: string[] }[] };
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
  judge?: 'convener' | 'verifier';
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

/** Host audit lives outside the sealed job journals and approval payload. */
export type DirectModelFailure = RuntimeModelFailure & {
  callId: string;
  runtime: RuntimeKind;
  stage: 'planning' | 'assignment' | 'worker' | 'verification' | 'delegation';
  role: 'chief' | 'convener' | 'worker' | 'verifier';
  next: 'waiting' | 'recovered' | 'decision' | 'manual' | 'storage' | 'inspect';
};

export type DirectDelegationAudit = {
  version: 1;
  approvalId: string;
  attempt: string;
  origin: 'automatic' | 'legacy' | 'explicit';
  state: 'started' | 'ended' | 'blocked' | 'settled';
  /** A stopped, isolated chief request may allow handoff even when replay is unsafe. */
  stoppedCallId?: string;
  basis: string;
};

export type DirectDelivery = {
  readonly flowVersion?: 'two-roles';
  delegationAudit?: DirectDelegationAudit[];
  modelFailures?: { target: string; fact: DirectModelFailure }[];
  reviewRule?: 3;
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
    verifierReviewRetry?: { jobId: string; seal: string; recountDigest?: string; ackDigest?: string; feedbackDigest?: string };
    verifierReceiptRetry?: DirectReceiptReview & { jobId: string; replacementId: string; historyDigest: string };
    verifierBindingRetry?: { jobId: string; replacementId: string; seal: string; previousSeal: string;
      authorizationDigest: string; historyDigest: string };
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
    execution?: DirectVerification['execution'];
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
    reviewTeams?: DurableExecutionContract['reviewTeams'];
    reviewRisk?: DurableExecutionContractReviewRisk;
    reviewMode?: DurableExecutionContractReviewMode;
  };
};

export type DirectDeliveryView = {
  flowVersion?: DirectDelivery['flowVersion'];
  joint?: boolean;
  review?: { mode: DurableExecutionContractReviewMode; risk: DurableExecutionContractReviewRisk;
    judge: 'convener' | 'verifier'; judged: number; total: number; active: boolean; blocked?: string };
  modelFailure?: DirectModelFailure;
  id: string;
  requirement: string;
  runtime: RuntimeKind;
  inputs: { id: string; text: string }[];
  changeMessages?: readonly DirectChangeMessage[];
  change?: { id: string; status: DirectChange['status']; publicationHeld: boolean; summary?: string;
    reviewRisk?: DurableExecutionContractReviewRisk; reviewMode?: DurableExecutionContractReviewMode;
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
