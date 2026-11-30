// lock.mjs — one gateway run per browser profile.
//
// The lock lives OUTSIDE the browser state directory (keyed by a hash of
// the state-dir path) so acquiring it never writes into the Ultra profile.
// Creation is O_EXCL-atomic; the file carries the owner pid. A lock whose
// owner is dead is reclaimed; a half-written lock is given a short grace
// period (the writer may be mid-write) and then reclaimed by mtime.

import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, statSync, unlinkSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { GwError } from './contract.mjs';

const GRACE_MS = 5000;          // half-written lock grace
const TTL_MS = 6 * 60 * 60 * 1000; // absolute ceiling for a live-looking lock

export function lockKeyFor(stateDir) {
  return createHash('sha256').update(String(stateDir)).digest('hex').slice(0, 16);
}

export function lockPathFor(lockDir, stateDir) {
  return join(lockDir, `${lockKeyFor(stateDir)}.lock`);
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return !!(e && e.code === 'EPERM'); }
}

// Pure decision helper (unit-tested): given what we found on disk, decide.
// found: null | { pid:number|null, mtimeMs:number, now:number }
export function decideLock(found) {
  if (!found) return 'acquire';
  const age = found.now - found.mtimeMs;
  if (found.pid === null) {
    // No parseable pid yet: writer may be mid-write.
    return age < GRACE_MS ? 'busy' : 'reclaim';
  }
  if (age > TTL_MS) return 'reclaim';
  return pidAlive(found.pid) ? 'busy' : 'reclaim';
}

export function readLock(path) {
  try {
    const raw = readFileSync(path, 'utf8');
    const m = raw.match(/"pid"\s*:\s*(\d+)/) || raw.match(/^(\d+)\s*$/m);
    return { pid: m ? Number(m[1]) : null, raw };
  } catch { return null; }
}

export function acquireLock(lockDir, stateDir) {
  mkdirSync(lockDir, { recursive: true, mode: 0o700 });
  const path = lockPathFor(lockDir, stateDir);
  for (let attempt = 0; attempt < 2; attempt++) {
    let fd;
    try {
      fd = openSync(path, 'wx', 0o600);
    } catch (e) {
      if (!e || e.code !== 'EEXIST') throw e;
      let st = null;
      try { st = statSync(path); } catch {}
      const found = st ? { pid: (readLock(path) || {}).pid ?? null, mtimeMs: st.mtimeMs, now: Date.now() } : null;
      if (decideLock(found) === 'busy') {
        throw new GwError('profile_locked', 'profile_locked', { lock: path, holder_pid: found ? found.pid : null });
      }
      try { unlinkSync(path); } catch {}
      continue;
    }
    const payload = JSON.stringify({ pid: process.pid, stateDir, started: new Date().toISOString() }) + '\n';
    writeSync(fd, payload);
    closeSync(fd);
    let released = false;
    return {
      path,
      release() {
        if (released) return;
        released = true;
        // Only remove the lock if it is still ours.
        const cur = readLock(path);
        if (cur && cur.pid === process.pid) { try { unlinkSync(path); } catch {} }
      },
    };
  }
  throw new GwError('profile_locked', 'profile_locked', { lock: path });
}

export function lockStatus(lockDir, stateDir) {
  const path = lockPathFor(lockDir, stateDir);
  if (!existsSync(path)) return { locked: false, path };
  const info = readLock(path);
  let st = null;
  try { st = statSync(path); } catch {}
  return { locked: true, path, pid: info ? info.pid : null, alive: info ? pidAlive(info.pid) : false, mtimeMs: st ? st.mtimeMs : null };
}
