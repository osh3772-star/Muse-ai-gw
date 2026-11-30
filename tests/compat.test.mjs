import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateCompat, loadContract } from '../lib/compat.mjs';

const contract = loadContract();

function fullProbe() {
  const f = () => 'function';
  const probe = { globals: {}, space: {}, page: {} };
  for (const n of contract.globals) probe.globals[n] = f();
  for (const n of contract.space) probe.space[n] = f();
  for (const n of contract.page) probe.page[n] = f();
  return probe;
}

test('full surface passes with chrome up', () => {
  const r = evaluateCompat(contract, fullProbe(), { chromeUp: true });
  assert.equal(r.ok, true);
  assert.equal(r.pageState, 'checked');
});

test('missing page method is reported by name', () => {
  const p = fullProbe();
  delete p.page.armFetch;
  const r = evaluateCompat(contract, p, { chromeUp: true });
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing, ['page.armFetch']);
});

test('missing global is reported', () => {
  const p = fullProbe();
  p.globals.taskSpace = 'undefined';
  const r = evaluateCompat(contract, p, { chromeUp: true });
  assert.equal(r.ok, false);
  assert.ok(r.missing.includes('global taskSpace'));
});

test('chrome down leaves page surface unverified, not blocking', () => {
  const p = fullProbe();
  p.page = {};
  const r = evaluateCompat(contract, p, { chromeUp: false });
  assert.equal(r.ok, true);
  assert.equal(r.pageState, 'unverified');
});
