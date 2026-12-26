import type { DirectDelivery, DirectJob, DirectReviewProgress, DirectReviewStop } from '../../src/model/direct-delivery.ts';
import { DirectDeliveryService, recordDeliveryActivity } from '../../src/pipeline/orchestration/direct-delivery.ts';
import { DirectRoleRunError, VerifierHostError } from './direct-delivery-roles.ts';
import type { SessionEvidence } from './direct-delivery-session-evidence.ts';
import { sessionText } from './direct-delivery-session.ts';
import { beginReview, reviewExpires, reviewFailure, reviewOf, reviewSession, seal, stopReview, teamEvidence, verifyReview,
  type Review } from './direct-delivery-session-review.ts';

type Options = {
  value: DirectDelivery; job: DirectJob; evidence: SessionEvidence; fingerprint: string; sameArtifacts: boolean;
  guard(): void;
  save(update: (current: DirectDelivery, row: DirectJob) => void): DirectDelivery;
  refresh(): Promise<SessionEvidence>;
  run(session: ReturnType<typeof reviewSession>, onStart: (turnId: string) => void, signal: AbortSignal): Promise<unknown>;
};

function persist(value: DirectDelivery, job: DirectJob, state: Review, previous?: string) {
  state.seal = seal(state);
  const aggregate = DirectDeliveryService.mergeReviewTeam(value, job, state, previous);
  if (aggregate.teams!.some(row => {
    const journal = row as Review;
    return !row.stop && !row.summary && (journal.opening || journal.turns.length && !journal.turns.at(-1)?.closed && !journal.turns.at(-1)?.isolated);
  })) job.sent = true;
  else delete job.sent;
}

// Called inside the host's failure transaction. A revoked or expired lease
// must never turn one team's finished work into another team's failure.
export function stopReviewTeams(value: DirectDelivery, job: DirectJob, reason: DirectReviewStop | undefined, error: unknown) {
  for (const row of reviewOf(job)?.teams ?? []) {
    if (row.attempt !== job.attempt || row.summary || row.stop) continue;
    const state = structuredClone(row) as Review;
    if (reason) stopReview(state, reason);
    else reviewFailure(state, error);
    delete state.opening;
    persist(value, job, state, row.seal);
  }
}

export async function runReviewTeams(options: Options): Promise<DirectReviewProgress> {
  const { value, job, evidence, fingerprint, sameArtifacts, guard } = options;
  guard();
  const teams = DirectDeliveryService.reviewTeams(value, job);
  if (!teams.length) throw new VerifierHostError(sessionText().changed);
  const start = reviewOf(job);
  const plans = teams.map(team => {
    const prior = start?.teams?.find(row => row.binding.teamId === team.id);
    const previous = job.verifierReviewRetry?.previous.teams?.find(row => row.binding.teamId === team.id);
    const state = beginReview(value, job, evidence, fingerprint, sameArtifacts, team);
    return { team, state, previous, last: prior?.seal };
  });
  // Write all initial seals in one transaction. Every later update uses the
  // latest job plus exactly one locally owned journal and its prior seal.
  let latest = options.save((current, row) => {
    for (const plan of plans) {
      if (plan.state.attempt !== job.attempt || plan.last === seal(plan.state)) continue;
      persist(current, row, plan.state, plan.last);
      plan.last = plan.state.seal;
    }
  });
  const audit = () => latest.jobs.find(row => row.id === job.id)!;
  const results = await Promise.allSettled(plans.map(async plan => {
    const { state, team, previous } = plan;
    const save = (turnId?: string) => {
      guard();
      latest = options.save((current, row) => {
        persist(current, row, state, plan.last);
        if (turnId) {
          row.turnId = turnId;
          recordDeliveryActivity(current, 'verification-started', row.id);
        }
      });
      plan.last = state.seal;
    };
    let source = evidence;
    while (!state.stop && !state.summary) {
      let open = true;
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      // Re-read the committed journal when the original timer wakes. A
      // newer acknowledgement may have advanced this group only.
      const monitor = () => {
        if (!open || state.stop || state.summary || !state.receiptRule) return;
        try {
          guard();
          const committed = reviewOf(audit())?.teams?.find(row => row.binding.teamId === team.id);
          if (!committed || committed.seal !== plan.last || committed.seal !== seal(state))
            throw new VerifierHostError(sessionText().changed);
          const remaining = reviewExpires(state) - Date.now();
          if (remaining > 0) {
            timer = setTimeout(monitor, remaining);
            return;
          }
          stopReview(state, 'timeout');
          delete state.opening;
          save();
        } catch (error) {
          controller.abort(error);
          return;
        }
        controller.abort(new VerifierHostError(sessionText().unfinished));
      };
      const live = () => {
        if (!open || controller.signal.aborted) throw new VerifierHostError(sessionText().unfinished);
        guard();
      };
      try {
        live();
        const session = reviewSession(state, teamEvidence(source, team), async () => {
          live();
          const fresh = await options.refresh();
          live();
          verifyReview(latest, audit(), fresh, fingerprint);
          return teamEvidence(fresh, team);
        }, () => { live(); save(); }, previous);
        state.opening = true;
        save();
        monitor();
        live();
        let failed: { error: unknown } | undefined;
        try {
          await options.run(session, turnId => {
            live();
            delete state.opening;
            session.started(turnId);
            save(turnId);
          }, controller.signal);
        } catch (error) { failed = { error }; }
        live();
        open = false;
        // A lost lookup alone can be resumed after isolation. It cannot
        // override a terminal model fault and start another recovery window.
        if (failed?.error instanceof DirectRoleRunError && failed.error.facts.modelFailure) throw failed.error;
        if (session.discardMissing()) {
          save();
          if (state.stop) break;
          source = await options.refresh();
          guard();
          verifyReview(latest, audit(), source, fingerprint);
          continue;
        }
        if (failed) throw failed.error;
        if (!session.rotate() && !state.summary) throw new VerifierHostError(sessionText().unfinished);
      } catch (error) {
        if (state.summary) throw error;
        guard();
        delete state.opening;
        reviewFailure(state, error);
        if (job.reviewSourceId) delete state.safeToRetry;
        if (seal(state) !== plan.last) save();
        throw error;
      } finally { open = false; clearTimeout(timer); }
    }
  }));
  guard();
  for (const result of results) if (result.status === 'rejected') throw result.reason;
  const aggregate = reviewOf(audit())!;
  if (!aggregate.summary || aggregate.stop || aggregate.pending.length) throw new VerifierHostError(sessionText().unfinished);
  return aggregate;
}
