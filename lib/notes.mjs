// notes.mjs — the answer vault (2026-12-01, adopted from
// pickle-ai-gw's notes vault + GW-02 normalization; design borrowed,
// implementation written for this tree).
//
// Every successful ask leaves a note under out/notes/, and an
// identical ask inside the reuse window is answered FROM the vault
// instead of paying for a second browser round-trip. The vault is
// plain files on purpose: a note is a Markdown document a person can
// open, grep, and delete — no database, no daemon state.
//
// Layout (under the gateway out dir):
//   notes/<YYYY-MM-DD>/<HHMMSS>-<provider>-<slug>.md   one ask
//   index/<YYYY-MM>.md                                 monthly list
//   index/notes.manifest.json                          machine index
//
// Normalization rules (GW-02, the split is deliberate):
//   - prompt identity (normPrompt) collapses whitespace and applies
//     NFC but PRESERVES case — "Explain X" and "explain X" are
//     different asks and must not reuse each other's answer.
//   - labels (normKey: provider, model, reasoning, tags, search)
//     fold case as well — a label is a name, not content.
//   - the file slug is lowercase and lossy; it is never an identity.
// Writes are atomic (tmp file in the same directory + fsync +
// rename + dir fsync): a crash mid-write leaves the old file or no
// file, never a torn one.

import {
  existsSync, mkdirSync, readdirSync, readFileSync, renameSync,
  writeFileSync, openSync, fsyncSync, closeSync, unlinkSync,
} from 'node:fs';
import { join, relative } from 'node:path';
import { randomBytes } from 'node:crypto';
import { answerSanity } from './answer.mjs';

export const MANIFEST_VERSION = 2;
export const DEFAULT_MAX_AGE_MS = 24 * 3600 * 1000;

export function normPrompt(s) {
  return String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim();
}

export function normKey(s) {
  return normPrompt(s).toLowerCase();
}

export function slugify(prompt, max = 40) {
  const slug = normKey(prompt)
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/g, '');
  return slug || 'note';
}

export function writeFileAtomic(path, data, mode = 0o600) {
  const dir = join(path, '..');
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `.${path.split('/').pop()}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`);
  writeFileSync(tmp, data, { mode });
  const fd = openSync(tmp, 'r');
  try { fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(tmp, path);
  try {
    const dfd = openSync(dir, 'r');
    try { fsyncSync(dfd); } finally { closeSync(dfd); }
  } catch { /* directory fsync is best-effort on some filesystems */ }
}

const pad = (n) => String(n).padStart(2, '0');

export function noteStamp(d = new Date()) {
  return {
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`,
    iso: d.toISOString(),
  };
}

function frontmatter(meta) {
  const lines = ['---'];
  for (const [k, v] of Object.entries(meta)) {
    if (v === undefined || v === null) continue;
    lines.push(`${k}: ${typeof v === 'string' ? JSON.stringify(v) : v}`);
  }
  lines.push('---');
  return lines.join('\n');
}

export function renderNote({ provider, model, reasoning, prompt, body, status = 'ok', ms = null, mode = null, tags = [] }, when = new Date()) {
  const st = noteStamp(when);
  const slug = slugify(prompt);
  const meta = {
    id: `${st.iso}-${provider}-${slug}`,
    created: st.iso,
    provider, model, reasoning, status,
    ms, mode,
    tags: JSON.stringify(tags),
    prompt_norm: normPrompt(prompt),
  };
  const text = `${frontmatter(meta)}\n\n## Prompt\n\n${prompt.trim()}\n\n## Answer\n\n${body.trim()}\n`;
  return { text, fileName: `${st.time}-${provider}-${slug}.md`, dateDir: st.date, meta };
}

export function parseNote(text) {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!m) return null;
  const meta = {};
  for (const line of m[1].split('\n')) {
    const i = line.indexOf(': ');
    if (i < 0) continue;
    const k = line.slice(0, i).trim();
    let v = line.slice(i + 2).trim();
    if (v.startsWith('"')) { try { v = JSON.parse(v); } catch { /* keep raw */ } }
    else if (/^-?\d+$/.test(v)) v = Number(v);
    meta[k] = v;
  }
  const rest = text.slice(m[0].length);
  const am = /\n## Answer\n\n?/.exec(rest);
  const promptPart = am ? rest.slice(0, am.index) : rest;
  const body = am ? rest.slice(am.index + am[0].length) : '';
  const prompt = promptPart.replace(/^\n?## Prompt\n\n?/, '').trim();
  return { meta, prompt, body: body.trim() };
}

export function saveNote(vaultDir, ask, when = new Date()) {
  const { text, fileName, dateDir, meta } = renderNote(ask, when);
  const path = join(vaultDir, 'notes', dateDir, fileName);
  writeFileAtomic(path, text);
  return { path, meta };
}

export function listNotes(vaultDir) {
  const root = join(vaultDir, 'notes');
  if (!existsSync(root)) return [];
  const out = [];
  for (const day of readdirSync(root).sort()) {
    const dayDir = join(root, day);
    let files;
    try { files = readdirSync(dayDir).sort(); } catch { continue; }
    for (const f of files) {
      if (!f.endsWith('.md')) continue;
      const path = join(dayDir, f);
      try {
        const note = parseNote(readFileSync(path, 'utf8'));
        if (note) out.push({ path, ...note });
      } catch { /* an unreadable note is skipped, never fatal */ }
    }
  }
  return out;
}

// The reuse rule: same provider/model/reasoning (labels, case-folded),
// same prompt (identity, case-preserved), status ok, inside the age
// window. Newest wins. A note whose body fails the same sanity check
// extraction applies is never served: notes filed before the app-error
// patterns were named (2026-12-02) carry error cards under status ok,
// and re-serving one would resurrect the failure the check now stops.
export function findReusable(vaultDir, { provider, model, reasoning, prompt, maxAgeMs = DEFAULT_MAX_AGE_MS }, now = new Date()) {
  const want = normPrompt(prompt);
  let best = null;
  for (const n of listNotes(vaultDir)) {
    const m = n.meta;
    if (m.status !== 'ok') continue;
    if (answerSanity(n.body, n.prompt)) continue;
    if (normKey(m.provider) !== normKey(provider)) continue;
    if (normKey(m.model) !== normKey(model)) continue;
    if (normKey(m.reasoning) !== normKey(reasoning)) continue;
    if (m.prompt_norm !== want) continue;
    const created = new Date(m.created).getTime();
    if (!Number.isFinite(created) || now.getTime() - created > maxAgeMs) continue;
    if (!best || created > new Date(best.meta.created).getTime()) best = n;
  }
  return best;
}

export function searchNotes(vaultDir, { q = '', tag = null, limit = 20 } = {}) {
  const needle = normKey(q);
  const hits = [];
  for (const n of listNotes(vaultDir)) {
    if (tag) {
      let tags = [];
      try { tags = JSON.parse(n.meta.tags || '[]'); } catch { /* no tags */ }
      if (!tags.some((t) => normKey(t) === normKey(tag))) continue;
    }
    if (needle) {
      const hay = normKey(`${n.meta.prompt_norm || ''}\n${n.body}`);
      if (!hay.includes(needle)) continue;
    }
    hits.push(n);
  }
  hits.sort((a, b) => String(b.meta.created).localeCompare(String(a.meta.created)));
  return hits.slice(0, limit);
}

export function rebuildIndex(vaultDir) {
  const notes = listNotes(vaultDir);
  const byMonth = new Map();
  const manifestNotes = [];
  for (const n of notes) {
    const month = String(n.meta.created || '').slice(0, 7) || 'unknown';
    const rel = relative(vaultDir, n.path);
    if (!byMonth.has(month)) byMonth.set(month, []);
    const pnorm = n.meta.prompt_norm || '';
    byMonth.get(month).push(
      `- ${String(n.meta.created || '').slice(0, 16).replace('T', ' ')} ${n.meta.provider}/${n.meta.model} (${n.meta.reasoning}) — ${pnorm.slice(0, 80)} → [note](../${rel})`,
    );
    manifestNotes.push({
      id: n.meta.id, created: n.meta.created, provider: n.meta.provider,
      model: n.meta.model, reasoning: n.meta.reasoning, status: n.meta.status,
      path: rel,
    });
  }
  const indexDir = join(vaultDir, 'index');
  mkdirSync(indexDir, { recursive: true });
  for (const [month, lines] of byMonth) {
    writeFileAtomic(join(indexDir, `${month}.md`), `# Notes ${month}\n\n${lines.join('\n')}\n`);
  }
  const manifest = { version: MANIFEST_VERSION, generated: new Date().toISOString(), count: manifestNotes.length, notes: manifestNotes };
  writeFileAtomic(join(indexDir, 'notes.manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}
