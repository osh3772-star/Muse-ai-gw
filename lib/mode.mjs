// mode.mjs — model / reasoning label parsing and comparison.
//
// Provider-neutral vocabulary: a "mode" is { model, reasoning }. Labels on
// web UIs show them joined by '·', '/', or a line break, and model names
// may appear with or without a version prefix ("4 Neon" vs "Neon").
// Pure functions only — this file is fully unit-tested offline.

export const MODELS = {
  '4-neon': { label: '4 Neon', tokens: ['4 Neon', 'Neon'], versionless: 'Neon' },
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
//   modelVersionless:false, raw:'4 Neon · 높음', parts:[...] }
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
  return { model, reasoning, modelVersionless, raw, parts };
}

// Does a seen mode satisfy the wanted mode? A versionless model sighting
// ("Neon" alone) is NOT proof of the versioned model — the caller must
// confirm it from the menu rows (see compareWithMenu).
export function modeMatches(seen, want) {
  if (!seen || !want) return false;
  if (want.model && seen.model !== want.model) return false;
  if (want.model && seen.modelVersionless) return false;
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
    if (want.reasoning && p.reasoning === want.reasoning) out.reasoning = true;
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
  const reasOk = !want.reasoning || conf.reasoning || (seen && seen.reasoning === want.reasoning);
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
    reasoning: seen ? seen.reasoning : null,
    modelVersionless: seen ? seen.modelVersionless : false,
    raw: seen ? seen.raw : '',
    parts: seen ? seen.parts : [],
  };
  if (!want) return out;
  const conf = menuConfirms(rows, want);
  if (want.model && conf.model) { out.model = want.model; out.modelVersionless = false; }
  if (want.reasoning && conf.reasoning) { out.reasoning = want.reasoning; }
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
