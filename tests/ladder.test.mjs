import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLadderPlans, isAppErrorFailure, isEmptyGeneration, nextPlanIndex } from '../lib/ladder.mjs';

const want = { model: '4-neon', reasoning: 'high' };
const appError = { status: 'app_error', reason: 'app_error_text', detail: {} };
const emptyGen = {
  status: 'timeout', reason: 'completion_timeout',
  detail: { lastLen: 0, stopVisible: false, turns: 1, beforeTurns: 0 },
};

test('default ladder: initial, retry, low, hydrogen', () => {
  const plans = buildLadderPlans(want);
  assert.deepEqual(plans.map(p => p.tag), ['initial', 'retry', 'low', 'hydrogen']);
  assert.deepEqual(plans[2].want, { model: '4-neon', reasoning: 'low' });
  // The hydrogen rung pins reasoning low together with the model.
  assert.deepEqual(plans[3].want, { model: '4-hydrogen', reasoning: 'low' });
});

test('AI_GW_NO_RECOVER leaves a single plan', () => {
  assert.deepEqual(buildLadderPlans(want, { noRecover: true }).map(p => p.tag), ['initial']);
});

test('AI_GW_NO_FALLBACK keeps the retry, drops low and hydrogen', () => {
  assert.deepEqual(buildLadderPlans(want, { noFallback: true }).map(p => p.tag), ['initial', 'retry']);
});

test('already-low want skips the duplicate low rung', () => {
  const plans = buildLadderPlans({ model: '4-neon', reasoning: 'low' });
  assert.deepEqual(plans.map(p => p.tag), ['initial', 'retry', 'hydrogen']);
});

test('already-hydrogen want has no hydrogen rung', () => {
  const plans = buildLadderPlans({ model: '4-hydrogen', reasoning: 'high' });
  assert.deepEqual(plans.map(p => p.tag), ['initial', 'retry', 'low']);
});

test('app_error advances one rung at a time and stops at the top', () => {
  const plans = buildLadderPlans(want);
  assert.equal(nextPlanIndex(plans, 0, appError), 1);
  assert.equal(nextPlanIndex(plans, 1, appError), 2);
  assert.equal(nextPlanIndex(plans, 2, appError), 3);
  assert.equal(nextPlanIndex(plans, 3, appError), -1);
  assert.equal(isAppErrorFailure(appError), true);
  assert.equal(isAppErrorFailure(emptyGen), false);
});

test('empty generation jumps straight to the low rung, once', () => {
  const plans = buildLadderPlans(want);
  assert.equal(isEmptyGeneration(emptyGen), true);
  assert.equal(nextPlanIndex(plans, 0, emptyGen), 2);
  // Already at low: no second low try.
  assert.equal(nextPlanIndex(plans, 2, emptyGen), -1);
  // Past low (hydrogen): no jump back.
  assert.equal(nextPlanIndex(plans, 3, emptyGen), -1);
});

test('empty generation requires no text, no stop button, at most one shell turn', () => {
  const base = { status: 'timeout', reason: 'completion_timeout' };
  assert.equal(isEmptyGeneration({ ...base, detail: { lastLen: 12, stopVisible: false, turns: 1, beforeTurns: 0 } }), false);
  assert.equal(isEmptyGeneration({ ...base, detail: { lastLen: 0, stopVisible: true, turns: 1, beforeTurns: 0 } }), false);
  assert.equal(isEmptyGeneration({ ...base, detail: { lastLen: 0, stopVisible: false, turns: 5, beforeTurns: 0 } }), false);
  assert.equal(isEmptyGeneration({ ...base, detail: { lastLen: 0, stopVisible: false, turns: 0, beforeTurns: 0 } }), true);
});

test('a dropped send never climbs (held reask family)', () => {
  const plans = buildLadderPlans(want);
  const dropped = { status: 'timeout', reason: 'response_timeout', detail: { dropped: 1, lastLen: 0 } };
  assert.equal(isEmptyGeneration(dropped), false);
  assert.equal(nextPlanIndex(plans, 0, dropped), -1);
});

test('other failures stop the ladder immediately', () => {
  const plans = buildLadderPlans(want);
  assert.equal(nextPlanIndex(plans, 0, { status: 'mode_unconfirmed', reason: 'x', detail: {} }), -1);
  assert.equal(nextPlanIndex(plans, 0, { status: 'empty_response', reason: 'x', detail: {} }), -1);
  assert.equal(nextPlanIndex(plans, 1, { status: 'auth_required', reason: 'x', detail: {} }), -1);
});
