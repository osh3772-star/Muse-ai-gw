import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs } from '../lib/cli.mjs';
import { GwError } from '../lib/contract.mjs';

const bad = (argv) => assert.throws(() => parseArgs(argv),
  e => e instanceof GwError && e.status === 'bad_args');

test('minimal ask parses with defaults', () => {
  const o = parseArgs(['ask', '-p', '질문']);
  assert.equal(o.provider, 'gemini');
  assert.equal(o.model, '4-neon');
  assert.equal(o.reasoning, 'high');
  assert.equal(o.timeout, 180);
});

test('ask without prompt is bad_args', () => bad(['ask']));
test('prompt and prompt-file together is bad_args', () => bad(['ask', '-p', 'x', '-f', 'y.md']));
test('empty prompt is bad_args', () => bad(['ask', '-p', '  ']));
test('unknown flag is bad_args', () => bad(['ask', '-p', 'x', '--nope']));
test('unknown provider is bad_args', () => bad(['ask', '-p', 'x', '--provider', 'nope']));
test('unknown command is bad_args', () => bad(['frobnicate']));
test('bad timeout is bad_args', () => bad(['ask', '-p', 'x', '--timeout', '-3']));

test('full ask parses', () => {
  const o = parseArgs(['ask', '--provider', 'chatgpt', '-f', 'q.md', '--timeout', '300', '--json', '--new-chat', '--keep-alive']);
  assert.equal(o.provider, 'chatgpt');
  assert.equal(o.promptFile, 'q.md');
  assert.equal(o.timeout, 300);
  assert.equal(o.json, true);
  assert.equal(o.newChat, true);
  assert.equal(o.keepAlive, true);
});

test('--keep-chat defaults off and parses on', () => {
  assert.equal(parseArgs(['ask', '-p', 'x']).keepChat, false);
  assert.equal(parseArgs(['ask', '-p', 'x', '--keep-chat']).keepChat, true);
});
