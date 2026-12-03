// ladder.mjs — the ask recovery ladder (pure logic, offline-tested).
//
// When the Gemini app itself refuses to produce an answer, one ask
// may climb a fixed ladder of re-attempts, each in a FRESH
// conversation (the CLI swaps the page label per attempt):
//
//   initial ──app_error──▶ retry (same mode, once)
//   retry   ──app_error──▶ low (reasoning '낮음', once)
//   low     ──app_error──▶ hydrogen (model '4-hydrogen' + reasoning
//                          '낮음' pinned together — the reasoning
//                          level is a global setting, so the model
//                          rung carries it along; pickle-ai-gw 22차)
//   any     ──empty generation──▶ low (once, jumping the retry rung)
//
// "Empty generation" is a completion timeout where nothing ever
// arrived: no answer text (lastLen 0), no stop button at the last
// sample (generation was not even running), and at most the one empty
// response shell for this prompt (turns - beforeTurns <= 1).
//
// Deliberately NOT triggers: a dropped send (status timeout, reason
// response_timeout) — that is the held reask/netpost family and stays
// un-retried — and any other failure status, which aborts the ladder
// immediately. No rung ever re-sends inside the same conversation, so
// a delivered answer can never be duplicated by the ladder.
//
// Escape hatches: AI_GW_NO_RECOVER=1 climbs nothing (single attempt);
// AI_GW_NO_FALLBACK=1 keeps the same-mode retry but drops the low and
// hydrogen rungs.
//
// Verdict fields: tries counts every attempt made; recovered is 1
// when an attempt after the first succeeded; fallback names the rung
// that produced the answer ('low' | 'hydrogen' | null).

export function buildLadderPlans(want, { noRecover = false, noFallback = false } = {}) {
  const base = { model: want.model, reasoning: want.reasoning };
  const plans = [{ want: base, tag: 'initial' }];
  if (noRecover) return plans;
  plans.push({ want: { ...base }, tag: 'retry' });
  if (noFallback) return plans;
  if (base.reasoning !== 'low') {
    plans.push({ want: { model: base.model, reasoning: 'low' }, tag: 'low' });
  }
  if (base.model !== '4-hydrogen') {
    plans.push({ want: { model: '4-hydrogen', reasoning: 'low' }, tag: 'hydrogen' });
  }
  return plans;
}

// Structural view of a failure: { status, reason, detail } — a
// GwError satisfies it, and tests can use plain objects.
export function isAppErrorFailure(f) {
  return !!f && f.status === 'app_error';
}

export function isEmptyGeneration(f) {
  if (!f || f.status !== 'timeout' || f.reason !== 'completion_timeout') return false;
  const d = f.detail || {};
  if ((d.lastLen ?? -1) !== 0) return false;
  if (d.stopVisible !== false) return false;
  if (typeof d.turns === 'number' && typeof d.beforeTurns === 'number'
      && d.turns - d.beforeTurns > 1) return false;
  return true;
}

// Index of the next plan to try after plan `idx` failed with
// `failure`, or -1 when the ladder stops (caller rethrows).
export function nextPlanIndex(plans, idx, failure) {
  if (isAppErrorFailure(failure)) {
    return idx + 1 < plans.length ? idx + 1 : -1;
  }
  if (isEmptyGeneration(failure)) {
    // Straight to the low rung, once — the same-mode retry is for
    // error cards, not for empty generations.
    return plans.findIndex((p, i) => i > idx && p.tag === 'low');
  }
  return -1;
}
