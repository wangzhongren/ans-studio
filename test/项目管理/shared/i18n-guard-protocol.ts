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
    count: 76,
    sha256: "580a29ff216d8080b75095e069e9d69117dda342d4b30017e77abb34ecb466de",
    reason: "Persisted dispatch role identifiers and deadline and verification recovery markers, plus model prompts and reply formats for planning, dispatch, self-tests, rework, and verification.",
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
  "app/desktop/session/fixed-workflow/stage-dispatch.ts": {
    count: 34,
    sha256: "96525f965156516109709ea2a3e5446730d35a6bae82243c423b702e26454eb4",
    reason: "Historical dispatch payloads, work order prompts, and evidence receipt summaries.",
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
