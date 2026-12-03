// mode.mjs — model / reasoning label parsing and comparison.
//
// Provider-neutral vocabulary: a "mode" is { model, reasoning }. Labels on
// web UIs show them joined by '·', '/', or a line break, and model names
// may appear with or without a version prefix ("4 Neon" vs "Neon").
// Pure functions only — this file is fully unit-tested offline.

export const MODELS = {
  '4-neon': { label: '4 Neon', tokens: ['4 Neon', 'Neon'], versionless: 'Neon' },
  // 4 Hydrogen (2026-12-03, measured by pickle-ai-gw 21/22차 and
  // adopted): a real selectable model with the same reasoning submenu
  // as Neon (낮음/보통/높음) — the 21차 claim that it has no reasoning
  // row was overturned by 22차 live measurement. It is the recovery
  // ladder's last rung (lib/ladder.mjs), never a default.
  '4-hydrogen': { label: '4 Hydrogen', tokens: ['4 Hydrogen', 'Hydrogen'], versionless: 'Hydrogen' },
  // 4 Carbon is registered as a NAME only (pickle-ai-gw 22차: on the
  // Pro account it sits behind a lock). Parsing may recognize it, but
  // nothing in this gateway may depend on selecting it — no default,
  // no ladder rung, no fallback.
  '4-carbon': { label: '4 Carbon', tokens: ['4 Carbon', 'Carbon'], versionless: 'Carbon', locked: true },
};

export const REASONING = {
  high:     { label: '높음', tokens: ['높음', '매우 철저함', 'High', 'Deep'] },
  standard: { label: '표준', tokens: ['표준', 'Standard'] },
  low:      { label: '낮음', tokens: ['낮음', 'Low'] },
  auto:     { label: '자동', tokens: ['자동', 'Auto', '자동 모드'] },
};

export function normalizeLabel(s) {
  return String(s || '').replace(/\s+/g, ' ').trim();
}

// Split a combined pill/menu label into its raw parts.
export function splitLabel(text) {
  return normalizeLabel(text).split(/\s*[·/|\n]\s*/).map(x => x.trim()).filter(Boolean);
}

function matchModelToken(part) {
  for (const [key, m] of Object.entries(MODELS)) {
    if (m.tokens.some(t => part === t || part.includes(t))) {
      return { key, versionless: !/\d/.test(part) && part === m.versionless };
    }
  }
  return null;
}

function matchReasoningToken(part) {
  for (const [key, r] of Object.entries(REASONING)) {
    if (r.tokens.some(t => part === t || part.includes(t))) return { key };
  }
  return null;
}

// parseModeLabel('4 Neon · 높음') -> { model:'4-neon', reasoning:'high',
//   modelVersionless:false, reasoningInferred:false, raw:'4 Neon · 높음',
//   parts:[...] }
//
// Omission rule (2026-12-03, pickle-ai-gw 22차 live measurement): the
// Gemini pill prints the reasoning level EXCEPT when the level is
// '낮음' — then it shows the model name alone ('Neon', '4 Hydrogen').
// A label that names a model but no reasoning level therefore READS
// as low, but that reading is an inference, not a sighting: it is
// flagged reasoningInferred and, on its own, never satisfies a wanted
// reasoning — the menu's selected reasoning row must confirm it
// (menuConfirms / modeSatisfied).
export function parseModeLabel(text) {
  const raw = normalizeLabel(text);
  const parts = splitLabel(raw);
  let model = null, reasoning = null, modelVersionless = false;
  for (const part of parts) {
    if (!model) {
      const mm = matchModelToken(part);
      if (mm) { model = mm.key; modelVersionless = mm.versionless; continue; }
    }
    if (!reasoning) {
      const rm = matchReasoningToken(part);
      if (rm) { reasoning = rm.key; continue; }
    }
    // A single fused part like 'Neon 높음' — try token scan as fallback.
    if (!model) { const mm = matchModelToken(part); if (mm) { model = mm.key; modelVersionless = mm.versionless; } }
    if (!reasoning) { const rm = matchReasoningToken(part); if (rm) reasoning = rm.key; }
  }
  let reasoningInferred = false;
  if (model && !reasoning) { reasoning = 'low'; reasoningInferred = true; }
  return { model, reasoning, modelVersionless, reasoningInferred, raw, parts };
}

// Does a seen mode satisfy the wanted mode? A versionless model sighting
// ("Neon" alone) is NOT proof of the versioned model — the caller must
// confirm it from the menu rows (see compareWithMenu). An INFERRED
// reasoning level (the omission rule in parseModeLabel) is likewise
// not a sighting: it never satisfies a wanted reasoning by itself.
export function modeMatches(seen, want) {
  if (!seen || !want) return false;
  if (want.model && seen.model !== want.model) return false;
  if (want.model && seen.modelVersionless) return false;
  if (want.reasoning && seen.reasoningInferred) return false;
  if (want.reasoning && seen.reasoning !== want.reasoning) return false;
  return true;
}

// Menu rows: [{ text, selected, kind }] where kind is 'model'|'reasoning'|null.
// A selected row whose text matches the wanted token confirms that axis.
export function menuConfirms(rows, want) {
  const out = { model: false, reasoning: false };
  for (const row of rows || []) {
    if (!row || !row.selected) continue;
    const p = parseModeLabel(row.text);
    if (want.model && p.model === want.model && !p.modelVersionless) out.model = true;
    // An inferred level (omission rule) confirms nothing: a selected
    // MODEL row carries no reasoning text, and its parse must not be
    // allowed to "confirm" the very level the pill omitted.
    if (want.reasoning && p.reasoning === want.reasoning && !p.reasoningInferred) out.reasoning = true;
    // Rows may carry the bare token without parseable structure.
    const t = normalizeLabel(row.text);
    if (want.model && MODELS[want.model] && MODELS[want.model].tokens.some(x => /\d/.test(x) && t.includes(x))) out.model = true;
    if (want.reasoning && REASONING[want.reasoning] && REASONING[want.reasoning].tokens.some(x => t.includes(x))) out.reasoning = true;
  }
  if (!want.model) out.model = true;
  if (!want.reasoning) out.reasoning = true;
  return out;
}

export function modeSatisfied(seen, menuRows, want) {
  if (modeMatches(seen, want)) return true;
  const conf = menuConfirms(menuRows, want);
  const modelOk = !want.model || conf.model || (seen && seen.model === want.model && !seen.modelVersionless);
  // An inferred reasoning level counts only when the menu confirms it;
  // an explicitly printed level counts as seen.
  const reasOk = !want.reasoning || conf.reasoning
    || (seen && seen.reasoning === want.reasoning && !seen.reasoningInferred);
  return modelOk && reasOk;
}

// The mode the page is effectively in, for reporting: axes the pill did
// not show (the current Gemini pill prints the model only, versionless,
// with no reasoning at all) are filled from what the menu's selected rows
// confirmed. Only axes the menu confirmed FOR THE WANTED VALUES are
// filled — this describes a mode that modeSatisfied() already accepted,
// it never upgrades an unconfirmed sighting.
export function effectiveSeen(seen, rows, want) {
  const out = {
    model: seen ? seen.model : null,
    // An inferred reasoning level is a hypothesis, not a sighting —
    // it is reported only once the menu confirms it (for the wanted
    // value, below); until then the axis reads as unknown.
    reasoning: seen ? (seen.reasoningInferred ? null : seen.reasoning) : null,
    modelVersionless: seen ? seen.modelVersionless : false,
    reasoningInferred: seen ? !!seen.reasoningInferred : false,
    raw: seen ? seen.raw : '',
    parts: seen ? seen.parts : [],
  };
  if (!want) return out;
  const conf = menuConfirms(rows, want);
  if (want.model && conf.model) { out.model = want.model; out.modelVersionless = false; }
  if (want.reasoning && conf.reasoning) { out.reasoning = want.reasoning; out.reasoningInferred = false; }
  return out;
}

export function wantFromOptions({ model = '4-neon', reasoning = 'high' } = {}) {
  return { model, reasoning };
}

export function describeMode(seen) {
  if (!seen) return null;
  const m = seen.model ? (MODELS[seen.model] ? MODELS[seen.model].label : seen.model) : '?';
  const r = seen.reasoning ? (REASONING[seen.reasoning] ? REASONING[seen.reasoning].label : seen.reasoning) : '?';
  return `${m} · ${r}`;
}
