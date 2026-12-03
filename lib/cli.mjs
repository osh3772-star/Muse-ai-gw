// cli.mjs — muse-ai-gw command line: ask / providers / doctor.

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { GwError, formatVerdict, verdictObject, exitFor } from './contract.mjs';
import { Daemon, defaultStateDir, pageScript } from './daemon.mjs';
import { checkCompat, compatError } from './compat.mjs';
import { acquireLock, lockStatus } from './lock.mjs';
import { getProvider, listProviders } from '../adapters/index.mjs';
import { runAsk } from '../adapters/base.mjs';
import { wantFromOptions } from './mode.mjs';
import { buildLadderPlans, nextPlanIndex } from './ladder.mjs';
import { createChatTracker } from './chats.mjs';
import { findReusable, saveNote, rebuildIndex, searchNotes } from './notes.mjs';

const HERE = new URL('..', import.meta.url).pathname;

export function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  if (!cmd || !['ask', 'providers', 'doctor', 'notes'].includes(cmd)) {
    throw new GwError('bad_args', 'unknown_command', { got: cmd || null, want: 'ask|providers|doctor|notes' });
  }
  if (cmd === 'notes') {
    const o = { cmd, json: false, notesCmd: rest[0] || null, query: '', tag: null, limit: 20 };
    if (!['search', 'rebuild'].includes(o.notesCmd)) {
      throw new GwError('bad_args', 'unknown_notes_command', { got: o.notesCmd, want: 'search|rebuild' });
    }
    const words = [];
    for (let i = 1; i < rest.length; i++) {
      const a = rest[i];
      if (a === '--json') o.json = true;
      else if (a === '--tag') {
        if (i + 1 >= rest.length) throw new GwError('bad_args', 'missing_value', { flag: a });
        o.tag = rest[++i];
      } else if (a === '--limit') {
        if (i + 1 >= rest.length) throw new GwError('bad_args', 'missing_value', { flag: a });
        const v = Number(rest[++i]);
        if (!Number.isFinite(v) || v <= 0) throw new GwError('bad_args', 'bad_limit', { got: a });
        o.limit = v;
      } else if (a.startsWith('--')) throw new GwError('bad_args', 'unknown_flag', { flag: a });
      else words.push(a);
    }
    o.query = words.join(' ');
    return o;
  }
  const o = {
    cmd, provider: 'gemini', model: '4-neon', reasoning: 'high',
    prompt: null, promptFile: null, out: null, json: false, stdout: false,
    stateDir: null, timeout: 180, keepAlive: false, newChat: false,
    lockDir: null, space: null, noReuse: false, maxAgeH: 24, keepChat: false,
  };
  const needVal = (i, flag) => {
    if (i + 1 >= rest.length) throw new GwError('bad_args', 'missing_value', { flag });
    return rest[i + 1];
  };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    switch (a) {
      case '--provider': o.provider = needVal(i, a); i++; break;
      case '--model': o.model = needVal(i, a); i++; break;
      case '--reasoning': o.reasoning = needVal(i, a); i++; break;
      case '-p': case '--prompt': o.prompt = needVal(i, a); i++; break;
      case '-f': case '--prompt-file': o.promptFile = needVal(i, a); i++; break;
      case '-o': case '--out': o.out = needVal(i, a); i++; break;
      case '--state-dir': o.stateDir = needVal(i, a); i++; break;
      case '--lock-dir': o.lockDir = needVal(i, a); i++; break;
      case '--space': o.space = needVal(i, a); i++; break;
      case '--timeout': {
        const v = Number(needVal(i, a)); i++;
        if (!Number.isFinite(v) || v <= 0) throw new GwError('bad_args', 'bad_timeout', { got: a });
        o.timeout = v; break;
      }
      case '--json': o.json = true; break;
      case '--stdout': o.stdout = true; break;
      case '--keep-alive': o.keepAlive = true; break;
      case '--keep-chat': o.keepChat = true; break;
      case '--new-chat': o.newChat = true; break;
      case '--no-reuse': o.noReuse = true; break;
      case '--max-age': {
        const v = Number(needVal(i, a)); i++;
        if (!Number.isFinite(v) || v <= 0) throw new GwError('bad_args', 'bad_max_age', { got: a });
        o.maxAgeH = v; break;
      }
      default: throw new GwError('bad_args', 'unknown_flag', { flag: a });
    }
  }
  if (cmd === 'ask') {
    if (!getProvider(o.provider)) throw new GwError('bad_args', 'unknown_provider', { provider: o.provider });
    if (o.prompt !== null && o.promptFile !== null) throw new GwError('bad_args', 'prompt_and_file');
    if (o.prompt === null && o.promptFile === null) throw new GwError('bad_args', 'no_prompt');
    if (o.prompt !== null && !o.prompt.trim()) throw new GwError('bad_args', 'empty_prompt');
  }
  return o;
}

async function readPrompt(o) {
  if (o.prompt !== null) return o.prompt;
  if (o.promptFile === '-') {
    const chunks = [];
    for await (const c of process.stdin) chunks.push(c);
    return Buffer.concat(chunks).toString('utf8');
  }
  const { readFileSync } = await import('node:fs');
  try { return readFileSync(o.promptFile, 'utf8'); } catch {
    throw new GwError('bad_args', 'prompt_file_unreadable', { file: o.promptFile });
  }
}

function stampName(provider) {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${provider}.md`;
}

function emit(o, result, body) {
  if (o.stdout && body !== undefined) {
    process.stdout.write(body.endsWith('\n') ? body : body + '\n');
    process.stderr.write(formatVerdict(result) + '\n');
    return;
  }
  if (o.json) { process.stdout.write(JSON.stringify(verdictObject(result), null, 2) + '\n'); return; }
  process.stdout.write(formatVerdict(result) + '\n');
}

async function cmdAsk(o) {
  const started = Date.now();
  const prompt = await readPrompt(o);
  if (!prompt.trim()) throw new GwError('bad_args', 'empty_prompt');
  const stateDir = o.stateDir || defaultStateDir();
  const lockDir = o.lockDir || process.env.MUSE_AI_GW_LOCK_DIR || join(HERE, '.run', 'locks');
  const outDir = process.env.MUSE_AI_GW_OUT_DIR || join(HERE, 'out');
  const want = wantFromOptions({ model: o.model, reasoning: o.reasoning });
  // Notes reuse (2026-12-01): an identical ask inside the window is
  // answered from the vault — before the lock, before the daemon.
  // Identity is the normalized prompt with case preserved; labels
  // (provider/model/reasoning) fold case. --no-reuse skips the vault,
  // --max-age <hours> sets the window (default 24).
  if (!o.noReuse) {
    const hit = findReusable(outDir, {
      provider: o.provider, model: want.model, reasoning: want.reasoning,
      prompt, maxAgeMs: o.maxAgeH * 3600 * 1000,
    });
    if (hit) {
      const result = {
        status: 'ok', provider: o.provider, model: want.model, reasoning: want.reasoning,
        ms: Date.now() - started, mode: hit.meta.mode || null, attempts: 0,
        turns: null, chars: hit.body.length, body: hit.body, warnings: [],
        detail: { reused: hit.path }, out: hit.path,
      };
      emit(o, result, result.body);
      return 0;
    }
  }
  const adapter = getProvider(o.provider);
  const lock = acquireLock(lockDir, `${stateDir}#${o.provider}`);
  const daemon = new Daemon(stateDir);
  const space = o.space || `muse-gw-${o.provider}`;
  try {
    const status = await daemon.status();
    const compat = await checkCompat(daemon, status);
    if (!compat.ok) throw compatError(compat);
    if (adapter.state !== 'implemented') {
      // Phases throw unsupported_yet themselves; route through runAsk for
      // a uniform verdict shape.
    }
    const ctx = {
      daemon, space,
      pageLabel: o.newChat ? `main-${Date.now()}` : 'main',
      prompt,
      want,
      timeoutMs: o.timeout * 1000,
      pollMs: Number(process.env.MUSE_AI_GW_POLL_MS || 700),
      stableMs: Number(process.env.MUSE_AI_GW_STABLE_MS || 1500),
      warnings: [],
      newChat: o.newChat,
      keepChat: o.keepChat,
      chatTracker: createChatTracker(),
    };
    // Chat cleanup settle (2026-12-03): after the ask settles —
    // success OR final failure — delete the conversations this run
    // created (adapter.cleanupChats, gemini only). The outcome rides
    // on the verdict as detail.cleanup (+ a cleanup_failed warning);
    // it never changes the ask's own status or exit code. --keep-chat
    // skips it (debugging); --keep-alive still cleans the chats and
    // only keeps the tab/space.
    const settleCleanup = async (target) => {
      if (!adapter.cleanupChats) return;
      if (o.keepChat) {
        target.detail = { ...(target.detail || {}), cleanup: 'kept' };
        return;
      }
      if (!ctx.chatTracker || !ctx.chatTracker.touched) return;
      try {
        const c = await adapter.cleanupChats(ctx);
        target.detail = {
          ...(target.detail || {}),
          cleanup: c.status,
          ...(c.deleted ? { deleted: c.deleted } : {}),
          ...(c.failed && c.failed.length ? { cleanup_failed: c.failed } : {}),
        };
        if (c.status === 'failed' || c.status === 'partial') {
          target.warnings = [...(target.warnings || []), 'cleanup_failed'];
        }
      } catch (e) {
        target.detail = { ...(target.detail || {}), cleanup: 'failed' };
        target.warnings = [...(target.warnings || []), 'cleanup_failed'];
      }
    };
    // Recovery ladder (2026-12-03; plan/classification in
    // lib/ladder.mjs, adopted in behavior from pickle-ai-gw 20차 and
    // re-implemented here). This supersedes the 2026-12-02 same-mode
    // app-error re-ask loop: when the app answers with its own error
    // card, no answer was ever delivered, so re-asking in a FRESH
    // conversation cannot duplicate one — retry the same mode once,
    // then fall back to reasoning '낮음', then to model 4 Hydrogen
    // (with '낮음' pinned). An empty generation (timeout, no text,
    // no stop button) jumps straight to the '낮음' rung, once. A
    // dropped send (response_timeout) is NOT a rung trigger: that is
    // the held reask family and stays un-retried, as does every
    // other failure. AI_GW_NO_RECOVER / AI_GW_NO_FALLBACK are the
    // escape hatches. The verdict reports tries / recovered /
    // fallback; the mode that actually answered is the one filed.
    const plans = buildLadderPlans(want, {
      noRecover: process.env.AI_GW_NO_RECOVER === '1',
      noFallback: process.env.AI_GW_NO_FALLBACK === '1',
    });
    let result = null;
    let lastErr = null;
    let tries = 0;
    let successTag = null;
    let idx = 0;
    while (idx >= 0 && idx < plans.length) {
      const plan = plans[idx];
      ctx.want = plan.want;
      if (tries > 0) ctx.pageLabel = `main-ladder-${Date.now()}-${tries}`;
      tries++;
      try {
        result = await runAsk(adapter, ctx);
        successTag = plan.tag;
        break;
      } catch (e) {
        lastErr = e;
        const next = nextPlanIndex(plans, idx, e);
        if (next < 0) break;
        ctx.warnings.push(`ladder_${plans[next].tag}`);
        idx = next;
      }
    }
    if (!result) {
      lastErr.detail = { ...(lastErr.detail || {}), tries, recovered: 0 };
      await settleCleanup(lastErr);
      throw lastErr;
    }
    result.tries = tries;
    result.recovered = tries > 1 ? 1 : 0;
    result.fallback = (successTag === 'low' || successTag === 'hydrogen') ? successTag : null;
    if (tries > 1) {
      result.detail = {
        ...(result.detail || {}),
        tries,
        recovered: 1,
        ...(result.fallback ? { fallback: result.fallback } : {}),
      };
    }
    mkdirSync(outDir, { recursive: true });
    const outPath = o.out ? resolve(o.out) : join(outDir, stampName(o.provider));
    writeFileSync(outPath, result.body.endsWith('\n') ? result.body : result.body + '\n', { mode: 0o600 });
    result.out = outPath;
    result.ms = Date.now() - started;
    // File the answer in the notes vault (2026-12-01) so a repeat ask
    // can reuse it. A vault failure never fails the ask — it rides as
    // a warning on the verdict.
    try {
      const saved = saveNote(outDir, {
        provider: result.provider, model: result.model, reasoning: result.reasoning,
        prompt, body: result.body, ms: result.ms, mode: result.mode,
      });
      rebuildIndex(outDir);
      result.detail = { ...(result.detail || {}), note: saved.path };
    } catch (e) {
      result.warnings = [...(result.warnings || []), `note_save_failed: ${String(e && e.message || e)}`];
    }
    await settleCleanup(result);
    emit(o, result, result.body);
    return 0;
  } catch (e) {
    if (e instanceof GwError && e.status === 'timeout' && e.detail && e.detail.partialText) {
      mkdirSync(outDir, { recursive: true });
      const p = join(outDir, stampName(o.provider).replace(/\.md$/, '.partial.md'));
      writeFileSync(p, e.detail.partialText, { mode: 0o600 });
      e.detail.partial_out = p;
    }
    throw e;
  } finally {
    if (!o.keepAlive) {
      try {
        await daemon.runJson(pageScript(space, 'main', 'return true;'), { timeoutMs: 5000 }).catch(() => {});
        await daemon.run(`const s = await taskSpace(${JSON.stringify(space)}); await s.finish({});`, { timeoutMs: 10000 }).catch(() => {});
      } catch { /* cleanup is best-effort */ }
    }
    lock.release();
  }
}

// Notes vault commands (2026-12-01): search reads the vault without
// a daemon; rebuild regenerates the monthly lists and the manifest
// from the notes on disk (the notes are the truth, the index is a
// view).
function cmdNotes(o) {
  const outDir = process.env.MUSE_AI_GW_OUT_DIR || join(HERE, 'out');
  if (o.notesCmd === 'rebuild') {
    const m = rebuildIndex(outDir);
    process.stdout.write(`notes: rebuilt index — ${m.count} notes, manifest v${m.version}\n`);
    return 0;
  }
  const hits = searchNotes(outDir, { q: o.query, tag: o.tag, limit: o.limit });
  if (o.json) {
    process.stdout.write(JSON.stringify(hits.map((h) => ({
      path: h.path, created: h.meta.created, provider: h.meta.provider,
      model: h.meta.model, reasoning: h.meta.reasoning, prompt: h.meta.prompt_norm,
    })), null, 2) + '\n');
    return 0;
  }
  for (const h of hits) {
    process.stdout.write(`${String(h.meta.created || '').slice(0, 16).replace('T', ' ')}  ${h.meta.provider}/${h.meta.model}  ${(h.meta.prompt_norm || '').slice(0, 80)}  ${h.path}\n`);
  }
  if (!hits.length) process.stdout.write('notes: no matches\n');
  return 0;
}

// Doctor in the Muse Ultra doctor.sh shape: a header line, one
// PASS/FAIL/SKIP line per check with a one-line reason, then a summary.
// Exit is non-zero only when a critical check fails (daemon down or
// contract mismatch) — a held lock or a skeleton adapter is not a failure.
async function cmdDoctor(o) {
  const stateDir = o.stateDir || defaultStateDir();
  const lockDir = o.lockDir || process.env.MUSE_AI_GW_LOCK_DIR || join(HERE, '.run', 'locks');
  const daemon = new Daemon(stateDir);
  const lines = [`doctor: muse-ai-gw — ${HERE.replace(/\/$/, '')}`];
  let npass = 0, nfail = 0, nskip = 0, ncrit = 0;
  const ok = (name, why) => { npass++; lines.push(`PASS  ${name.padEnd(12)} ${why}`); };
  const bad = (name, why, crit = false) => { nfail++; if (crit) ncrit++; lines.push(`FAIL  ${name.padEnd(12)} ${why}`); };
  const skip = (name, why) => { nskip++; lines.push(`SKIP  ${name.padEnd(12)} ${why}`); };

  ok('state-dir', stateDir);
  if (daemon.present) ok('socket', `${daemon.sock} present`);
  else bad('socket', `${daemon.sock} absent`, true);

  let status = null;
  if (daemon.present) {
    try {
      status = await daemon.status();
      ok('daemon', `up pid=${status.pid} chrome=${status.chrome} profile=${status.profile}`);
    } catch (e) {
      bad('daemon', `down reason=${e.reason || e.status} — start it from the Ultra side (run.sh warm); the gateway never starts it`, true);
    }
  } else {
    bad('daemon', 'down — start it from the Ultra side (run.sh warm); the gateway never starts it', true);
  }

  if (status) {
    try {
      const compat = await checkCompat(daemon, status);
      if (compat.ok) ok('contract', `daemon surface matches daemon-contract.json (page surface ${compat.pageState})`);
      else bad('contract', `surface mismatch missing=${compat.missing.join(',')}`, true);
    } catch (e) {
      bad('contract', `probe failed reason=${e.reason || e.status}`, true);
    }
  } else {
    skip('contract', 'daemon down — surface not probed');
  }

  for (const p of listProviders()) {
    if (p.state === 'implemented') ok(`adapter-${p.id}`, 'implemented');
    else skip(`adapter-${p.id}`, `${p.state} — not implemented yet`);
  }

  const lk = lockStatus(lockDir, `${stateDir}#gemini`);
  ok('lock', lk.locked ? `held pid=${lk.pid} alive=${lk.alive}` : 'free');

  const vaultDir = join(homedir(), 'workspace', 'agent-vault');
  if (existsSync(vaultDir)) ok('agent-vault', `present (${vaultDir}) — auth_required hands off with next_action=vault-login`);
  else skip('agent-vault', 'absent — vault-login handoff unavailable');

  lines.push(`doctor: ${npass} pass, ${nfail} fail (${ncrit} critical), ${nskip} skip — ${ncrit ? 'degraded' : 'ok'}`);
  process.stdout.write(lines.join('\n') + '\n');
  return ncrit ? 1 : 0;
}

export async function main(argv) {
  let o;
  try {
    o = parseArgs(argv);
  } catch (e) {
    if (e instanceof GwError) {
      process.stderr.write(formatVerdict({ status: e.status, reason: e.reason, detail: e.detail }) + '\n');
      return exitFor(e.status);
    }
    throw e;
  }
  try {
    if (o.cmd === 'providers') {
      for (const p of listProviders()) process.stdout.write(`${p.id}\t${p.state}\n`);
      return 0;
    }
    if (o.cmd === 'doctor') return await cmdDoctor(o);
    if (o.cmd === 'notes') return cmdNotes(o);
    return await cmdAsk(o);
  } catch (e) {
    if (e instanceof GwError) {
      const r = {
        status: e.status, reason: e.reason, detail: e.detail || {},
        provider: (e.detail && e.detail.provider) || o.provider,
        model: (e.detail && e.detail.model) || o.model,
        reasoning: (e.detail && e.detail.reasoning) || o.reasoning,
        recovered: e.detail && e.detail.recovered,
        tries: e.detail && e.detail.tries,
        ms: e.detail && e.detail.ms,
        out: (e.detail && e.detail.partial_out) || undefined,
      };
      if (o.json) process.stdout.write(JSON.stringify(verdictObject(r), null, 2) + '\n');
      else process.stderr.write(formatVerdict(r) + '\n');
      return exitFor(e.status);
    }
    process.stderr.write(`%%GW%% status=fail code=internal_error reason=unclassified cause=${String(e && e.message || e)}\n`);
    return exitFor('internal_error');
  }
}
