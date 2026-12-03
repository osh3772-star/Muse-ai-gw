// chats.mjs — per-run Gemini conversation tracking for chat cleanup
// (pure logic, offline-tested; the page work lives in the adapter).
//
// The rule is structural, not heuristic: a run may delete ONLY the
// conversations it created itself. The adapter notes
//   start   — a conversation id already open before this run's first
//             submit (a continued chat). NEVER deleted.
//   created — ids that appeared during the run and are not start.
// Because deletion targets are tracked ids, not titles or answer
// text, a user conversation can never be selected by resemblance
// (the manual gemini-chat-cleanup skill's body-matching exists for
// the historical backlog, where no tracking was in place).

export function chatIdFromUrl(u) {
  const m = /\/app\/([A-Za-z0-9_-]+)/.exec(String(u || ''));
  return m ? m[1] : null;
}

export function createChatTracker() {
  return { start: new Set(), created: new Set(), touched: false };
}

// Record the conversation open before this run submits anything.
export function noteStartChat(t, url) {
  if (!t || !url) return null;
  t.touched = true;
  const id = chatIdFromUrl(url);
  if (!id) return null;
  t.start.add(id);
  t.created.delete(id);
  return id;
}

// Record a conversation id observed during the run.
export function noteSeenChat(t, url) {
  if (!t || !url) return null;
  t.touched = true;
  const id = chatIdFromUrl(url);
  if (id && !t.start.has(id)) t.created.add(id);
  return id;
}

// What cleanup should do, decided before any page work:
//   skipped_none     — nothing was created (or no page was ever read)
//   skipped_existing — only the pre-existing (start) chat was seen
//   pending          — delete exactly these ids
export function cleanupPlan(t) {
  if (!t || !t.touched) return { status: 'skipped_none', ids: [] };
  const ids = [...t.created].filter(id => !t.start.has(id));
  if (!ids.length) return { status: t.start.size ? 'skipped_existing' : 'skipped_none', ids: [] };
  return { status: 'pending', ids };
}

// Final status from the ground-truth re-collection after a reload:
// an id counts as deleted only when it is absent there.
export function cleanupOutcome(ids, stillPresent) {
  const gone = ids.filter(id => !stillPresent.includes(id));
  if (gone.length === ids.length) return { status: 'deleted', deleted: gone.length, failed: [] };
  if (gone.length > 0) {
    return { status: 'partial', deleted: gone.length, failed: ids.filter(id => stillPresent.includes(id)) };
  }
  return { status: 'failed', deleted: 0, failed: [...ids] };
}
