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

const HERE = new URL('..', import.meta.url).pathname;

export function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  if (!cmd || !['ask', 'providers', 'doctor'].includes(cmd)) {
    throw new GwError('bad_args', 'unknown_command', { got: cmd || null, want: 'ask|providers|doctor' });
  }
  const o = {
    cmd, provider: 'gemini', model: '4-neon', reasoning: 'high',
    prompt: null, promptFile: null, out: null, json: false, stdout: false,
    stateDir: null, timeout: 180, keepAlive: false, newChat: false,
    lockDir: null, space: null,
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
      case '--new-chat': o.newChat = true; break;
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
      want: wantFromOptions({ model: o.model, reasoning: o.reasoning }),
      timeoutMs: o.timeout * 1000,
      pollMs: Number(process.env.MUSE_AI_GW_POLL_MS || 700),
      stableMs: Number(process.env.MUSE_AI_GW_STABLE_MS || 1500),
      warnings: [],
      newChat: o.newChat,
    };
    const result = await runAsk(adapter, ctx);
    mkdirSync(outDir, { recursive: true });
    const outPath = o.out ? resolve(o.out) : join(outDir, stampName(o.provider));
    writeFileSync(outPath, result.body.endsWith('\n') ? result.body : result.body + '\n', { mode: 0o600 });
    result.out = outPath;
    result.ms = Date.now() - started;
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
    return await cmdAsk(o);
  } catch (e) {
    if (e instanceof GwError) {
      const r = {
        status: e.status, reason: e.reason, detail: e.detail || {},
        provider: (e.detail && e.detail.provider) || o.provider,
        model: (e.detail && e.detail.model) || o.model,
        reasoning: (e.detail && e.detail.reasoning) || o.reasoning,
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
