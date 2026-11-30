import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acquireLock, decideLock, lockPathFor } from '../lib/lock.mjs';
import { GwError } from '../lib/contract.mjs';

const dir = () => mkdtempSync(join(tmpdir(), 'gw-lock-'));

test('acquire then second acquire is profile_locked; release frees', () => {
  const d = dir();
  const a = acquireLock(d, '/state/x');
  assert.throws(() => acquireLock(d, '/state/x'),
    e => e instanceof GwError && e.status === 'profile_locked');
  a.release();
  const b = acquireLock(d, '/state/x');
  b.release();
});

test('different state dirs do not block each other', () => {
  const d = dir();
  const a = acquireLock(d, '/state/a');
  const b = acquireLock(d, '/state/b');
  a.release(); b.release();
});

test('dead pid lock is reclaimed', () => {
  const d = dir();
  const p = lockPathFor(d, '/state/dead');
  writeFileSync(p, JSON.stringify({ pid: 99999999, stateDir: '/state/dead' }));
  const old = new Date(Date.now() - 60000);
  utimesSync(p, old, old);
  const a = acquireLock(d, '/state/dead');
  a.release();
});

test('decideLock: fresh half-written lock is busy, old is reclaim', () => {
  const now = Date.now();
  assert.equal(decideLock(null), 'acquire');
  assert.equal(decideLock({ pid: null, mtimeMs: now, now }), 'busy');
  assert.equal(decideLock({ pid: null, mtimeMs: now - 10000, now }), 'reclaim');
  assert.equal(decideLock({ pid: 99999999, mtimeMs: now, now }), 'reclaim');
});
