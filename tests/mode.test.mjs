import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseModeLabel, modeMatches, menuConfirms, modeSatisfied, effectiveSeen, describeMode } from '../lib/mode.mjs';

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

test('effectiveSeen fills pill-missing axes from menu-confirmed rows', () => {
  // The live pill shows only "Neon" (versionless, no reasoning part).
  const seen = parseModeLabel('Neon');
  const rows = [
    { text: '심층 분석 / 4 Neon', selected: true },
    { text: '높음 / 매우 철저함', selected: true },
  ];
  const eff = effectiveSeen(seen, rows, want);
  assert.equal(eff.model, '4-neon');
  assert.equal(eff.modelVersionless, false);
  assert.equal(eff.reasoning, 'high');
  assert.equal(describeMode(eff), '4 Neon · 높음');
});

test('effectiveSeen never upgrades an unconfirmed sighting', () => {
  const seen = parseModeLabel('Neon');
  const eff = effectiveSeen(seen, [{ text: '4 Neon', selected: false }], want);
  assert.equal(eff.modelVersionless, true);
  assert.equal(eff.reasoning, null);
  assert.equal(describeMode(eff), '4 Neon · ?');
});

test('4 Hydrogen parses as a model with the same reasoning rules', () => {
  const p = parseModeLabel('4 Hydrogen · 높음');
  assert.equal(p.model, '4-hydrogen');
  assert.equal(p.reasoning, 'high');
  assert.equal(p.modelVersionless, false);
  assert.equal(p.reasoningInferred, false);
  const v = parseModeLabel('Hydrogen · 낮음');
  assert.equal(v.model, '4-hydrogen');
  assert.equal(v.modelVersionless, true);
  assert.equal(v.reasoning, 'low');
});

test('4 Carbon is recognized by name only', () => {
  const p = parseModeLabel('4 Carbon · 높음');
  assert.equal(p.model, '4-carbon');
  assert.equal(p.reasoning, 'high');
});

test('omitted reasoning level reads as inferred low, never a sighting', () => {
  // The pill omits the level only when it is 낮음 — but the reading
  // is an inference: it must not satisfy a wanted reasoning alone.
  const p = parseModeLabel('4 Neon');
  assert.equal(p.model, '4-neon');
  assert.equal(p.reasoning, 'low');
  assert.equal(p.reasoningInferred, true);
  assert.equal(modeMatches(p, { model: '4-neon', reasoning: 'low' }), false);
  assert.equal(modeSatisfied(p, [], { model: '4-neon', reasoning: 'low' }), false);
});

test('menu confirmation settles an inferred low', () => {
  const seen = parseModeLabel('Neon');
  const rows = [
    { text: '심층 분석 / 4 Neon', selected: true },
    { text: '낮음', selected: true },
  ];
  const w = { model: '4-neon', reasoning: 'low' };
  assert.equal(modeSatisfied(seen, rows, w), true);
  const eff = effectiveSeen(seen, rows, w);
  assert.equal(eff.reasoning, 'low');
  assert.equal(eff.reasoningInferred, false);
});

test('an inferred low does not override a menu showing a higher level', () => {
  const seen = parseModeLabel('4 Neon');
  const rows = [
    { text: '심층 분석 / 4 Neon', selected: true },
    { text: '높음 / 매우 철저함', selected: true },
  ];
  assert.equal(modeSatisfied(seen, rows, { model: '4-neon', reasoning: 'low' }), false);
});
