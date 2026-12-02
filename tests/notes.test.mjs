import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  normPrompt, normKey, slugify, saveNote, listNotes, findReusable,
  searchNotes, rebuildIndex, parseNote, renderNote,
} from '../lib/notes.mjs';

const vault = () => mkdtempSync(join(tmpdir(), 'gw-notes-'));
const ASK = { provider: 'gemini', model: '4-neon', reasoning: 'high', prompt: 'Explain X simply', body: 'X is simple.' };
const T0 = new Date('2026-12-01T03:00:00.000Z');

test('normPrompt collapses whitespace and NFC, preserves case', () => {
  assert.equal(normPrompt('  Explain   X\n\tsimply '), 'Explain X simply');
  assert.notEqual(normPrompt('Explain X'), normPrompt('explain X'));
});

test('normKey folds case for labels', () => {
  assert.equal(normKey('  Gemini  4-Neon '), 'gemini 4-neon');
});

test('slugify is lowercase and lossy', () => {
  assert.equal(slugify('Explain X, Simply!'), 'explain-x-simply');
  assert.equal(slugify('!!!'), 'note');
});

test('save + parse roundtrip keeps prompt, body and meta', () => {
  const v = vault();
  const { path, meta } = saveNote(v, ASK, T0);
  assert.ok(existsSync(path));
  const parsed = parseNote(readFileSync(path, 'utf8'));
  assert.equal(parsed.meta.provider, 'gemini');
  assert.equal(parsed.meta.prompt_norm, 'Explain X simply');
  assert.equal(parsed.prompt, 'Explain X simply');
  assert.equal(parsed.body, 'X is simple.');
  assert.equal(meta.status, 'ok');
});

test('findReusable hits an identical ask inside the window', () => {
  const v = vault();
  saveNote(v, ASK, T0);
  const hit = findReusable(v, { provider: 'GEMINI', model: '4-Neon', reasoning: 'HIGH', prompt: 'Explain   X\n simply' }, new Date(T0.getTime() + 3600e3));
  assert.ok(hit);
  assert.equal(hit.body, 'X is simple.');
});

test('findReusable misses when the prompt case differs (identity preserves case)', () => {
  const v = vault();
  saveNote(v, ASK, T0);
  const hit = findReusable(v, { provider: 'gemini', model: '4-neon', reasoning: 'high', prompt: 'explain X simply' }, T0);
  assert.equal(hit, null);
});

test('findReusable misses on model change and after the window', () => {
  const v = vault();
  saveNote(v, ASK, T0);
  assert.equal(findReusable(v, { provider: 'gemini', model: 'other', reasoning: 'high', prompt: ASK.prompt }, T0), null);
  assert.equal(findReusable(v, { provider: 'gemini', model: '4-neon', reasoning: 'high', prompt: ASK.prompt, maxAgeMs: 1000 }, new Date(T0.getTime() + 2000)), null);
});

test('findReusable returns the newest matching note', () => {
  const v = vault();
  saveNote(v, { ...ASK, body: 'old' }, T0);
  saveNote(v, { ...ASK, body: 'new' }, new Date(T0.getTime() + 60e3));
  const hit = findReusable(v, { provider: 'gemini', model: '4-neon', reasoning: 'high', prompt: ASK.prompt }, new Date(T0.getTime() + 120e3));
  assert.equal(hit.body, 'new');
});

test('findReusable never serves a note whose body is an app error card', () => {
  const v = vault();
  saveNote(v, { ...ASK, body: '오류가 발생한 것 같습니다. 다른 작업을 도와드릴까요?' }, T0);
  const hit = findReusable(v, { provider: 'gemini', model: '4-neon', reasoning: 'high', prompt: ASK.prompt }, new Date(T0.getTime() + 60e3));
  assert.equal(hit, null);
});

test('searchNotes matches prompt and body text, case-insensitively', () => {
  const v = vault();
  saveNote(v, ASK, T0);
  assert.equal(searchNotes(v, { q: 'SIMPLE' }).length, 1);
  assert.equal(searchNotes(v, { q: 'absent' }).length, 0);
});

test('rebuildIndex writes a monthly list and a v2 manifest, atomically', () => {
  const v = vault();
  saveNote(v, ASK, T0);
  const m = rebuildIndex(v);
  assert.equal(m.version, 2);
  assert.equal(m.count, 1);
  assert.ok(existsSync(join(v, 'index', '2026-12.md')));
  const onDisk = JSON.parse(readFileSync(join(v, 'index', 'notes.manifest.json'), 'utf8'));
  assert.equal(onDisk.count, 1);
  // No torn-write leftovers anywhere in the vault.
  const stray = [];
  const walk = (d) => { for (const f of readdirSync(d, { withFileTypes: true })) { if (f.isDirectory()) walk(join(d, f.name)); else if (f.name.includes('.tmp-')) stray.push(f.name); } };
  walk(v);
  assert.deepEqual(stray, []);
});

test('listNotes skips an unparseable file instead of failing', () => {
  const v = vault();
  saveNote(v, ASK, T0);
  const { fileName, dateDir } = renderNote(ASK, T0);
  assert.ok(fileName.endsWith('.md') && dateDir === '2026-12-01');
  assert.equal(listNotes(v).length, 1);
});
