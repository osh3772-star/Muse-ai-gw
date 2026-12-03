import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatIdFromUrl, createChatTracker, noteStartChat, noteSeenChat, cleanupPlan, cleanupOutcome } from '../lib/chats.mjs';

test('chat id parses from app urls only', () => {
  assert.equal(chatIdFromUrl('https://gemini.google.com/app/abc123XYZ_-'), 'abc123XYZ_-');
  assert.equal(chatIdFromUrl('https://gemini.google.com/app'), null);
  assert.equal(chatIdFromUrl('https://gemini.google.com/'), null);
  assert.equal(chatIdFromUrl(''), null);
  assert.equal(chatIdFromUrl(null), null);
});

test('a pre-existing (start) chat is never a deletion target', () => {
  const t = createChatTracker();
  noteStartChat(t, 'https://gemini.google.com/app/oldchat1');
  noteSeenChat(t, 'https://gemini.google.com/app/oldchat1');
  const plan = cleanupPlan(t);
  assert.equal(plan.status, 'skipped_existing');
  assert.deepEqual(plan.ids, []);
});

test('only ids created during the run are planned for deletion', () => {
  const t = createChatTracker();
  noteStartChat(t, 'https://gemini.google.com/app/oldchat1');
  noteSeenChat(t, 'https://gemini.google.com/app/newchat2');
  noteSeenChat(t, 'https://gemini.google.com/app/newchat3');
  noteSeenChat(t, 'https://gemini.google.com/app/oldchat1');
  const plan = cleanupPlan(t);
  assert.equal(plan.status, 'pending');
  assert.deepEqual(plan.ids.sort(), ['newchat2', 'newchat3']);
});

test('an untouched tracker plans nothing', () => {
  const t = createChatTracker();
  assert.equal(cleanupPlan(t).status, 'skipped_none');
  noteSeenChat(t, 'https://gemini.google.com/app');
  assert.equal(cleanupPlan(t).status, 'skipped_none');
});

test('an id noted as start after being seen is removed from created', () => {
  const t = createChatTracker();
  noteSeenChat(t, 'https://gemini.google.com/app/somechat');
  noteStartChat(t, 'https://gemini.google.com/app/somechat');
  assert.equal(cleanupPlan(t).status, 'skipped_existing');
});

test('outcome is believed only from the post-reload recollection', () => {
  assert.deepEqual(cleanupOutcome(['a', 'b'], []), { status: 'deleted', deleted: 2, failed: [] });
  assert.deepEqual(cleanupOutcome(['a', 'b'], ['b']), { status: 'partial', deleted: 1, failed: ['b'] });
  assert.deepEqual(cleanupOutcome(['a'], ['a']), { status: 'failed', deleted: 0, failed: ['a'] });
});
