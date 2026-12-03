// contract.mjs — verdict (판정) statuses, exit codes, and output formatting.
//
// Every run of the gateway ends in exactly one verdict, expressed the way
// the Muse Ultra stack expresses outcomes everywhere else:
//   - text: ONE final line, `%%GW%% status=ok|fail code=<status|-> ...`
//     (same shape as run.sh's %%CHAIN%% line: status is ok|fail, the
//     specific outcome rides in code=, elapsed is elapsed_s in seconds)
//   - JSON (--json): { ok, status, ... } with a snake_case status,
//     the vault-login.mjs shape.
//   - exit codes are few and semantic, following chain.sh / vault-match:
//     0 ok · 2 bad args (usage) · 3 descend to another route
//     (unsupported_yet) · 4 held by another run (profile_locked) ·
//     5 vault-login handoff (auth_required) · 1 any other failure,
//     with the status string carrying the specifics.
// Callers branch on the exit code / status string, never on prose. This
// module is the single source of truth for that table.

export const STATUSES = {
  ok:               { exit: 0, next: null },
  bad_args:         { exit: 2, next: 'fix_args' },
  unsupported_yet:  { exit: 3, next: 'use_another_route' },
  profile_locked:   { exit: 4, next: 'retry_later' },
  auth_required:    { exit: 5, next: 'vault-login' },
  mode_unconfirmed: { exit: 1, next: 'check_mode_manually' },
  timeout:          { exit: 1, next: 'raise_timeout_or_read_partial' },
  unreachable:      { exit: 1, next: 'start_daemon' },
  script_failed:    { exit: 1, next: 'inspect_detail' },
  empty_response:   { exit: 1, next: 'retry' },
  app_error:        { exit: 1, next: 'retry' },
  daemon_incompat:  { exit: 1, next: 'align_daemon_contract' },
  internal_error:   { exit: 1, next: 'inspect_detail' },
};

export class GwError extends Error {
  constructor(status, reason, detail = {}) {
    super(reason ? `${status}: ${reason}` : status);
    this.status = status;
    this.reason = reason || null;
    this.detail = detail;
  }
}

export function exitFor(status) {
  const v = STATUSES[status];
  return v ? v.exit : STATUSES.internal_error.exit;
}

export function nextActionFor(status, detail = {}) {
  if (detail && detail.next_action) return detail.next_action;
  const v = STATUSES[status];
  return v ? v.next : null;
}

function elapsedS(r) {
  if (r.elapsed_s !== undefined && r.elapsed_s !== null) return r.elapsed_s;
  if (r.ms === undefined || r.ms === null) return null;
  return Math.round(r.ms / 1000);
}

// One-line verdict in the %%CHAIN%% family shape: a grep-able marker,
// status=ok|fail, code=<snake_case status|->, then key=value pairs.
// Values with spaces or quotes are JSON-quoted so the line stays
// parseable by eye and by regex.
export function formatVerdict(r) {
  const ok = r.status === 'ok';
  const parts = ['%%GW%%', `status=${ok ? 'ok' : 'fail'}`, `code=${ok ? '-' : r.status}`];
  const push = (k, v) => {
    if (v === undefined || v === null || v === '') return;
    const s = String(v);
    parts.push(`${k}=${/[\s"=]/.test(s) ? JSON.stringify(s) : s}`);
  };
  push('provider', r.provider);
  push('model', r.model);
  push('reasoning', r.reasoning);
  push('elapsed_s', elapsedS(r));
  push('reason', ok ? null : r.reason);
  push('mode', r.mode);
  push('attempts', r.attempts);
  push('recovered', r.recovered);
  push('tries', r.tries);
  push('fallback', r.fallback);
  push('turns', r.turns);
  push('chars', r.chars);
  push('out', r.out);
  push('next_action', ok ? null : nextActionFor(r.status, r.detail));
  if (r.detail && r.detail.missing) push('missing', Array.isArray(r.detail.missing) ? r.detail.missing.join(',') : r.detail.missing);
  if (r.detail && r.detail.fix) push('fix', r.detail.fix);
  if (r.detail && r.detail.reused) push('reused', r.detail.reused);
  if (r.detail && r.detail.note) push('note', r.detail.note);
  if (r.detail && r.detail.dropped) push('dropped', r.detail.dropped);
  if (r.detail && r.detail.cleanup) push('cleanup', r.detail.cleanup);
  if (r.detail && r.detail.deleted) push('deleted', r.detail.deleted);
  return parts.join(' ');
}

export function verdictObject(r) {
  return {
    ok: r.status === 'ok',
    status: r.status,
    provider: r.provider || null,
    model: r.model || null,
    reasoning: r.reasoning || null,
    elapsed_s: elapsedS(r),
    reason: r.reason || null,
    mode: r.mode || null,
    attempts: r.attempts ?? null,
    recovered: r.recovered ?? null,
    tries: r.tries ?? null,
    fallback: r.fallback ?? null,
    turns: r.turns ?? null,
    chars: r.chars ?? null,
    out: r.out || null,
    next_action: r.status === 'ok' ? null : nextActionFor(r.status, r.detail),
    warnings: r.warnings || [],
    detail: r.detail || {},
  };
}
