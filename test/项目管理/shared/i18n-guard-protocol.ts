// Exact source literals that are identifiers, prompts, correction formats, and historical evidence.
// An added or edited Chinese literal changes the count or digest and makes the guard fail.
// Digests cover the ordered literal source, with line endings normalized for native CI.
export const PROTOCOL_LITERALS: Readonly<Record<string, { count: number; sha256: string; reason: string }>> = {
  "app/desktop/direct-delivery-change.ts": {
    count: 15,
    sha256: "dd08e5771a9077cbf752f0baba256afcadbd2ffb25756f103e150180c336bdaf",
    reason: "Model instructions for supported self-test evidence and the answer, clarify, or change reply formats.",
  },
  "app/desktop/direct-delivery-file-store.ts": {
    count: 1,
    sha256: "b53b0581bdfbe96401d0fa6831caf8b278dae070295c718cf8c7c2b767bbefd1",
    reason: "Existing on-disk role-card directory excluded from project file delivery.",
  },
  "app/desktop/direct-delivery.ts": {
    count: 78,
    sha256: "b1b6384fd70ffcd4dc902b82eb29ebc506c055f5f05c1cc3431444b082195cf5",
    reason: "Persisted dispatch role identifiers, current and historical deadlines, verification recovery markers, plus model prompts and reply formats for planning, shared contract corrections, dispatch, self-tests, rework, and verification.",
  },
  "app/desktop/durable-acceptance-workspace.ts": {
    count: 26,
    sha256: "f8ed03d5b37e894ddf813bb4a94ecb8af1558e8040f20b08c1559a2b57912ba7",
    reason: "Historical handback validation, evidence syntax examples, and the formal audit marker and instructions.",
  },
  "app/desktop/durable-blocked-routing.ts": {
    count: 6,
    sha256: "cc913446cf1eb10475834f53bdd42b69ed141881b42fe7e1c703fac30d59e1f8",
    reason: "Persisted recovery commands and historical evidence and handback detail formatting.",
  },
  "app/desktop/durable-document-revision.ts": {
    count: 3,
    sha256: "8a22542910d07e4084d1a91db25db8a12f7d22e9bb654df499dd7ee82a3fbf3b",
    reason: "Historical correction input syntax and original revision diagnostics.",
  },
  "app/desktop/durable-workflow-a.ts": {
    count: 8,
    sha256: "c4c8e66bb34c9a5b5e45fce1be969d83b7b96df205f63ecc3eeb8460870f6393",
    reason: "Historical report diagnostics, worker dispatch instructions, and recorded Git evidence.",
  },
  "app/desktop/external-ai-task-view.ts": {
    count: 1,
    sha256: "aa85d63176dc4a9c7607e1d30930a871f52e46d9319a7a19fdade325428ee469",
    reason: "Chinese secret, internal context, and prompt markers in the external task redaction pattern must match regardless of locale.",
  },
  "app/desktop/session/fixed-workflow/stage-dispatch.ts": {
    count: 34,
    sha256: "96525f965156516109709ea2a3e5446730d35a6bae82243c423b702e26454eb4",
    reason: "Historical dispatch payloads, work order prompts, and evidence receipt summaries.",
  },
  "app/desktop/shared-contract.ts": {
    count: 7,
    sha256: "2c4e234fbceb5141fc09de4007080e9f262c8f225c59e20b551b5f5458192dd4",
    reason: "Read-only shared contract model instructions, compatibility evidence requirements, and source delimiters.",
  },
  "app/renderer/src/chat/DirectDeliveryPanel.tsx": {
    count: 3,
    sha256: "b942ac8292f08462f2fb2227d7315566ed55f612e3650e48ee802472b4688378",
    reason: "Persisted dispatch role identifiers mapped to shared display keys.",
  },
  "app/renderer/src/chat/decision-dialog.ts": {
    count: 1,
    sha256: "c5f945a4024587a48b94aaa6e795e2f8f59d80d67c6e32740eba5538f8c73d86",
    reason: "Historical correction input syntax shared with the desktop receiver.",
  },
};
