import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatVerdict, verdictObject, exitFor } from '../lib/contract.mjs';

test('verdict line for ok follows the %%CHAIN%% family shape', () => {
  const line = formatVerdict({ status: 'ok', provider: 'gemini', model: '4-neon', reasoning: 'high', ms: 8456, mode: '4 Neon · 높음', chars: 5, out: '/tmp/a.md' });
  assert.match(line, /^%%GW%% status=ok code=- /);
  assert.match(line, /elapsed_s=8/);
  assert.match(line, /mode="4 Neon · 높음"/);
  assert.ok(!line.includes('next_action'));
  assert.ok(!line.includes(' ms='));
});

test('verdict line for auth_required carries vault-login next action', () => {
  const line = formatVerdict({ status: 'auth_required', reason: 'login_required' });
  assert.match(line, /^%%GW%% status=fail code=auth_required /);
  assert.match(line, /next_action=vault-login/);
  assert.equal(exitFor('auth_required'), 5);
});

test('json verdict shape is the vault-login shape {ok, status}', () => {
  const o = verdictObject({ status: 'mode_unconfirmed', reason: 'mode_not_applied', ms: 2500, detail: { seen: 1 } });
  assert.equal(o.ok, false);
  assert.equal(o.status, 'mode_unconfirmed');
  assert.equal(o.elapsed_s, 3);
  assert.equal(o.next_action, 'check_mode_manually');
  assert.deepEqual(o.detail, { seen: 1 });
});

test('exit codes follow chain.sh / vault-match semantics', () => {
  assert.equal(exitFor('ok'), 0);
  assert.equal(exitFor('bad_args'), 2);
  assert.equal(exitFor('unsupported_yet'), 3);
  assert.equal(exitFor('profile_locked'), 4);
  assert.equal(exitFor('auth_required'), 5);
  assert.equal(exitFor('mode_unconfirmed'), 1);
  assert.equal(exitFor('daemon_incompat'), 1);
  assert.equal(exitFor('unreachable'), 1);
  assert.equal(exitFor('nonsense_status'), 1);
});

test('ladder and cleanup fields ride the verdict line and json', () => {
  const r = {
    status: 'ok', provider: 'gemini', model: '4-hydrogen', reasoning: 'low', ms: 9000,
    recovered: 1, tries: 4, fallback: 'hydrogen', chars: 10, out: '/tmp/b.md',
    detail: { cleanup: 'deleted', deleted: 2 },
  };
  const line = formatVerdict(r);
  assert.match(line, /recovered=1/);
  assert.match(line, /tries=4/);
  assert.match(line, /fallback=hydrogen/);
  assert.match(line, /cleanup=deleted/);
  assert.match(line, /deleted=2/);
  const o = verdictObject(r);
  assert.equal(o.recovered, 1);
  assert.equal(o.tries, 4);
  assert.equal(o.fallback, 'hydrogen');
});

test('plain verdicts gain no ladder fields', () => {
  const line = formatVerdict({ status: 'ok', provider: 'gemini', model: '4-neon', reasoning: 'high', ms: 1000, chars: 3 });
  assert.ok(!line.includes('recovered='));
  assert.ok(!line.includes('tries='));
  assert.ok(!line.includes('fallback='));
  const o = verdictObject({ status: 'ok' });
  assert.equal(o.recovered, null);
  assert.equal(o.tries, null);
  assert.equal(o.fallback, null);
});
