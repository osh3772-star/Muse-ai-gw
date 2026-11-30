import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseModeLabel, modeMatches, menuConfirms, modeSatisfied } from '../lib/mode.mjs';

const want = { model: '4-neon', reasoning: 'high' };

test('parses combined pill label', () => {
  const p = parseModeLabel('4 Neon · 높음');
  assert.equal(p.model, '4-neon');
  assert.equal(p.reasoning, 'high');
  assert.equal(p.modelVersionless, false);
});

test('versionless model label is flagged, not accepted', () => {
  const p = parseModeLabel('Neon · 높음');
  assert.equal(p.model, '4-neon');
  assert.equal(p.modelVersionless, true);
  assert.equal(modeMatches(p, want), false);
});

test('wrong reasoning does not match', () => {
  const p = parseModeLabel('4 Neon · 자동');
  assert.equal(modeMatches(p, want), false);
});

test('menu selected rows confirm versioned model + reasoning', () => {
  const rows = [
    { text: '심층 분석 / 4 Neon', selected: true },
    { text: '높음 / 매우 철저함', selected: true },
    { text: '2.5 Pro', selected: false },
  ];
  const c = menuConfirms(rows, want);
  assert.equal(c.model, true);
  assert.equal(c.reasoning, true);
  const seen = parseModeLabel('Neon');
  assert.equal(modeSatisfied(seen, rows, want), true);
});

test('unselected menu rows confirm nothing', () => {
  const rows = [{ text: '4 Neon', selected: false }, { text: '높음', selected: false }];
  const c = menuConfirms(rows, want);
  assert.equal(c.model, false);
  assert.equal(c.reasoning, false);
});

test('empty label parses to nulls', () => {
  const p = parseModeLabel('');
  assert.equal(p.model, null);
  assert.equal(p.reasoning, null);
});
