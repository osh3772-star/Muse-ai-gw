import { test } from 'node:test';
import assert from 'node:assert/strict';
import { treeToMarkdown, SERIALIZE_FN_SRC } from '../lib/dom2md.mjs';

const t = (text) => ({ tag: '#text', text });
const el = (tag, children, attrs) => ({ tag, children, ...(attrs ? { attrs } : {}) });

test('heading + paragraph + emphasis', () => {
  const tree = el('DIV', [
    el('H2', [t('제목')]),
    el('P', [t('본문 '), el('STRONG', [t('굵게')]), t(' 끝')]),
  ]);
  assert.equal(treeToMarkdown(tree), '## 제목\n\n본문 **굵게** 끝');
});

test('nested list', () => {
  const tree = el('UL', [
    el('LI', [t('하나'), el('UL', [el('LI', [t('하나-일')])])]),
    el('LI', [t('둘')]),
  ]);
  assert.equal(treeToMarkdown(tree), '- 하나\n  - 하나-일\n- 둘');
});

test('code fence keeps raw newlines', () => {
  const tree = el('PRE', [t('a\nb\n')]);
  assert.equal(treeToMarkdown(tree), '```\na\nb\n```');
});

test('code-block component node fences with its language', () => {
  const tree = el('DIV', [
    el('P', [t('예제:')]),
    { tag: 'CODE-BLOCK', children: [], codeBlock: { lang: 'python', text: 'print(1)\nprint(2)' } },
  ]);
  assert.equal(treeToMarkdown(tree), '예제:\n\n```python\nprint(1)\nprint(2)\n```');
});

test('table with header separator and pipe escape', () => {
  const tree = el('TABLE', [
    el('TR', [el('TH', [t('A')]), el('TH', [t('B')])]),
    el('TR', [el('TD', [t('x|y')]), el('TD', [t('2')])]),
  ]);
  assert.equal(treeToMarkdown(tree), '| A | B |\n| --- | --- |\n| x\\|y | 2 |');
});

test('link and blockquote', () => {
  const tree = el('DIV', [
    el('P', [el('A', [t('링크')], { href: 'https://example.com' })]),
    el('BLOCKQUOTE', [el('P', [t('인용')])]),
  ]);
  assert.equal(treeToMarkdown(tree), '[링크](https://example.com)\n\n> 인용');
});

test('buttons and scripts are skipped', () => {
  const tree = el('DIV', [el('BUTTON', [t('복사')]), el('P', [t('실제 답변')])]);
  assert.equal(treeToMarkdown(tree), '실제 답변');
});

// Minimal fake DOM for the page-side serializer source.
function fakeEl(tag, children = [], attrs = {}, className = '') {
  return {
    nodeType: 1, tagName: tag, childNodes: children, className,
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
  };
}
const fakeText = (s) => ({ nodeType: 3, nodeValue: s });

test('serialize fn round-trips through treeToMarkdown', () => {
  const fn = new Function(`${SERIALIZE_FN_SRC}; return gwSerialize;`)();
  const dom = fakeEl('DIV', [
    fakeEl('P', [fakeText('안녕 '), fakeEl('STRONG', [fakeText('세계')])]),
    fakeEl('BUTTON', [fakeText('복사')]),
  ]);
  const tree = fn(dom);
  assert.equal(treeToMarkdown(tree), '안녕 **세계**');
});

test('serializer skips the visually-hidden response label', () => {
  const fn = new Function(`${SERIALIZE_FN_SRC}; return gwSerialize;`)();
  const dom = fakeEl('DIV', [
    fakeEl('H6', [fakeText('Gemini의 응답')], {}, 'cdk-visually-hidden screen-reader-model-response-label'),
    fakeEl('P', [fakeText('실제 답변')]),
  ]);
  assert.equal(treeToMarkdown(fn(dom)), '실제 답변');
});
