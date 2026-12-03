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

export type DirectApproval = {
  id: string;
  kind: 'contract' | 'delivery' | 'issue';
  summary: string;
  details?: string;
  options: { id: string; label: string; requiresDetail?: boolean }[];
  jobId?: string;
  recommendedOption?: string;
};

export type DirectDelivery = {
  id: string;
  requestId: string;
  projectRoot: string;
  identity: string;
  runtime: RuntimeKind;
  inputs: DirectInput[];
  jobs: DirectJob[];
  decisions: { id: string; option: string; label?: string; detail?: string; at: string; actor: 'customer' | 'delegated' }[];
  approval?: DirectApproval;
  draft?: { contract: DurableExecutionContract; digest: string };
  contract?: { value: DurableExecutionContract; digest: string; decisionId: string };
  base?: DirectFileSnapshot;
  integrated?: { snapshot: DirectFileSnapshot; itemIds: string[] };
  superseded?: { contract: NonNullable<DirectDelivery['contract']>; verification?: DirectVerification; candidateId?: string }[];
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
  summary?: string;
  jobs: (Pick<DirectJob, 'id' | 'role' | 'title' | 'status' | 'detail'> & { retryable?: boolean })[];
  activeWorkers: readonly Pick<DirectJob, 'id' | 'role'>[];
  approval?: DirectApproval;
  receipt?: DirectDelivery['receipt'];
  lastDecision?: { id: string; actor: 'customer' | 'delegated'; label: string; detail?: string };
  canStart: boolean;
};
export type DirectDeliveryResult = DurableResult<DirectDeliveryView | null>;
