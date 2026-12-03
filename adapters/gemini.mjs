// gemini.mjs — adapter #1 (implemented): Gemini web, model '4 Neon',
// reasoning 'high' by default.
//
// The contract that matters: the prompt is sent ONLY after the mode has
// been read, and — if it differed — reset and re-read. If the mode cannot
// be confirmed, the run ends mode_unconfirmed and nothing is sent. A wrong-model
// answer filed as a right-model answer is worse than no answer.
//
// All page loads run under the daemon's Fetch gate (armFetch) with a
// Gemini-app host allowlist — the gateway never loads a page unfiltered.

import { GwError } from '../lib/contract.mjs';
import { pageScript } from '../lib/daemon.mjs';
import { parseModeLabel, modeSatisfied, menuConfirms, effectiveSeen, describeMode, MODELS, REASONING } from '../lib/mode.mjs';
import { treeToMarkdown } from '../lib/dom2md.mjs';
import { answerSanity, extractPlausible } from '../lib/answer.mjs';
import { noteStartChat, noteSeenChat, cleanupPlan, cleanupOutcome } from '../lib/chats.mjs';
import * as P from './gemini-page.mjs';

export const GEMINI_CFG = {
  appUrl: 'https://gemini.google.com/app',
  pillSel: ['[data-test-id="bard-mode-menu-button"]', 'bard-mode-switcher button', '[data-test-id="bard-mode-switcher"] button', 'button[aria-label*="모드"]', 'button[aria-label*="mode" i]'],
  editorSel: ['rich-textarea [contenteditable="true"]', 'div[contenteditable="true"][role="textbox"]', 'div[contenteditable="true"]'],
  sendSel: ['button[aria-label*="보내기"]', 'button[aria-label*="Send"]', 'button.send-button'],
  stopSel: ['button[aria-label*="중지"]', 'button[aria-label*="Stop"]', 'button[aria-label*="답변 중지"]'],
  responseSel: ['model-response', 'message-content.model-response-text', '.model-response-text', 'structured-content-container'],
  menuRowSel: ['[role="menuitem"]', '[role="option"]', '[role="menuitemradio"]', 'mat-option', '.mat-mdc-option'],
  reasoningTriggerTexts: ['사고 수준', 'Thinking level', 'Reasoning'],
  consent: {
    bannerSel: ['section.gem-banner-container', 'gem-banner', '[data-test-id="gem-banner"]'],
    accept: ['확인', '동의', '확인했습니다', 'OK', 'Agree', 'Got it'],
  },
  menuMs: 4000,
  pillWaitMs: 30000,
  appWaitMs: 20000,
  gotoRetries: 2,
  gotoReadyPollMs: 8000,
  // Chat cleanup (2026-12-03, our SIDE-NAVIGATION-V2 measurements —
  // see gemini-page.mjs): the actions-menu panel and its delete
  // button. gem-popover-menu is an empty shell in this UI and is
  // deliberately absent.
  chatRowLinkSel: 'a[href*="/app/"]',
  chatMenuPanelSel: '.mat-mdc-menu-panel.conversation-actions-menu',
  chatDeleteBtnSel: 'button[data-test-id="delete-button"]',
  chatDialogSel: '[role="dialog"], .mat-mdc-dialog-container, mat-dialog-container',
  chatPollMs: 300,
  chatMenuWaitMs: 2500,
  chatConfirmWaitMs: 2500,
  chatGoneWaitMs: 3000,
  chatOpenAttempts: 3,
  // Send-observation window: how long submitPrompt watches for the
  // turn to register before declaring send_not_observed (it never
  // re-sends either way). 10s proved too tight on a slow app day
  // (2026-12-02: short asks took 50-100s end-to-end and a long-prompt
  // send registered nothing inside 10s); 30s is observation only —
  // the no-duplicate-send rule is unchanged.
  sendMs: 30000,
  modeAttempts: 3,
  chunk: 1800,
  // Fetch gate allowlist for the Gemini app (exact host or subdomain).
  fetchAllowHosts: ['gemini.google.com', 'google.com', 'gstatic.com', 'googleapis.com', 'googleusercontent.com'],
};

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Reporting note: the pill label alone is versionless and carries no
// reasoning part ("Neon"; aria: "현재 Neon 모드 사용 중"), so a mode
// confirmed from the menu is reported via lib/mode.mjs's effectiveSeen()
// — the verdict names what was actually verified ("4 Neon · 높음")
// instead of the pill's partial label ("4 Neon · ?"). Confirmation logic
// itself (modeSatisfied / menuConfirms) is unchanged.

function ev(ctx, fn, arg, timeoutMs = 30000) {
  const body = `return await page.evaluate(${fn.toString()}, ${JSON.stringify(arg)});`;
  return ctx.daemon.runJson(pageScript(ctx.space, ctx.pageLabel, body), { timeoutMs });
}

async function gotoAppOnce(ctx) {
  const allow = JSON.stringify(GEMINI_CFG.fetchAllowHosts);
  const body = `
    page.armFetch((req) => {
      try {
        const u = new URL(req.url);
        if (u.protocol === 'data:' || u.protocol === 'blob:') return 'continue';
        const h = u.hostname;
        const ok = ${allow}.some(x => h === x || h.endsWith('.' + x));
        if (!ok) return 'fail';
        if ((req.resourceType === 'Image' || req.resourceType === 'Media') && !h.endsWith('gstatic.com')) return 'fail';
        return 'continue';
      } catch { return 'fail'; }
    }, 'fail');
    await page.goto(${JSON.stringify(GEMINI_CFG.appUrl)});
    return { url: await page.evaluate(() => location.href) };
  `;
  return ctx.daemon.runJson(pageScript(ctx.space, ctx.pageLabel, body), { timeoutMs: 45000 });
}

function isLoadTimeout(e) {
  const hay = `${(e && e.message) || ''} ${JSON.stringify((e && e.detail) || {})}`;
  return /load timeout/i.test(hay);
}

// The daemon's page.goto waits only 15s for the load event and then
// throws — but Page.navigate was already issued, and under the Fetch
// gate the app's load event routinely lands later than that while the
// page itself becomes usable (measured live 2026-12-02: an ask died
// at exactly 15s on a healthy app). A load timeout is therefore not
// fatal here: first poll whether the app arrived anyway (editor,
// login form, or a chrome-error page checkAuth can classify); only
// if it did not, re-navigate — up to gotoRetries extra times. Any
// other goto failure (invalid selector, daemon errors) propagates
// unchanged.
async function gotoApp(ctx) {
  let lastErr = null;
  for (let attempt = 0; attempt <= GEMINI_CFG.gotoRetries; attempt++) {
    try {
      return await gotoAppOnce(ctx);
    } catch (e) {
      if (!isLoadTimeout(e)) throw e;
      lastErr = e;
      const deadline = Date.now() + GEMINI_CFG.gotoReadyPollMs;
      while (Date.now() < deadline) {
        let pr = null;
        try { pr = await probe(ctx); } catch { /* page mid-navigation; keep polling */ }
        if (pr && (pr.editorPresent || pr.loginFormPresent || pr.isErrorPage)) {
          ctx.probe = pr;
          return { url: pr.url, loadTimeoutRecovered: true };
        }
        await sleep(700);
      }
      if (attempt < GEMINI_CFG.gotoRetries) await sleep(1000);
    }
  }
  throw lastErr;
}

async function probe(ctx) { return ev(ctx, P.gwProbe, GEMINI_CFG); }

// Chat tracking helpers (2026-12-03): best-effort URL reads feeding
// lib/chats.mjs. A failed read never disturbs the ask flow.
async function noteStartNow(ctx) {
  try {
    const loc = await ev(ctx, P.gwLocation, GEMINI_CFG);
    noteStartChat(ctx.chatTracker, loc && loc.url);
  } catch { /* best-effort */ }
}

async function noteSeenNow(ctx) {
  try {
    const loc = await ev(ctx, P.gwLocation, GEMINI_CFG);
    noteSeenChat(ctx.chatTracker, loc && loc.url);
  } catch { /* best-effort */ }
}

// The mode pill renders long after the editor on a cold load —
// measured 11-17s after navigation completed (2026-12-02, two cold
// samples; pickle-ai-gw measured the same gap at ~20s on 2026-12-01).
// checkAuth returns the moment the editor paints, so a single
// immediate probe reads pillText null on a healthy page. Poll for
// the pill before anyone judges it missing.
async function probePill(ctx) {
  let pr = await probe(ctx);
  const deadline = Date.now() + GEMINI_CFG.pillWaitMs;
  while (!pr.pillText && !pr.pillAria && Date.now() < deadline) {
    await sleep(700);
    pr = await probe(ctx);
  }
  return pr;
}

export const gemini = {
  id: 'gemini',
  state: 'implemented',

  async checkAuth(ctx) {
    await gotoApp(ctx);
    const deadline = Date.now() + GEMINI_CFG.appWaitMs;
    let last = null;
    while (Date.now() < deadline) {
      last = await probe(ctx);
      if (last.isErrorPage) {
        // chrome-error:// (ERR_TUNNEL_CONNECTION_FAILED, DNS, ...) is a
        // network-layer failure, not an app state — classify it unreachable so
        // the caller fixes the tunnel/proxy instead of debugging the app.
        throw new GwError('unreachable', 'page_unreachable', {
          url: last.url, next_action: 'check_network_or_proxy',
        });
      }
      if (last.editorPresent) {
        ctx.probe = last;
        // Chat tracking (2026-12-03): whatever conversation is open
        // before this run submits anything is a pre-existing chat —
        // cleanup must never select it.
        noteStartChat(ctx.chatTracker, last.url);
        return;
      }
      if (last.loginFormPresent) break;
      await sleep(700);
    }
    if (last && last.loginFormPresent) {
      throw new GwError('auth_required', 'login_required', {
        url: last.url,
        next_action: 'vault-login',
        hint: 'persistent Ultra profile has no live Google session — run meta-muse-ultra/vault-login.mjs (agent-vault item google-osh3772) against gemini.google.com, then retry',
      });
    }
    throw new GwError('script_failed', 'app_not_ready', { probe: last });
  },

  async ensureModelAndReasoning(ctx) {
    let consent = null;
    try {
      const c = await ev(ctx, P.gwClickConsent, GEMINI_CFG);
      if (c && c.found) consent = c;
    } catch { /* consent handling is best-effort; mode read will surface blockers */ }
    let attempts = 0;
    let lastSeen = null;
    let lastOptions = [];
    let pillReloaded = false;
    while (attempts <= GEMINI_CFG.modeAttempts) {
      let pr = await probePill(ctx);
      if (!pr.pillText && !pr.pillAria && pr.editorPresent && !pillReloaded) {
        // Still no pill after the full wait: pickle-ai-gw measured
        // that re-asking for the app URL re-renders the picker
        // subtree. One reload + re-wait before the pill is called
        // missing — the fail-closed verdict itself is unchanged.
        pillReloaded = true;
        try { await gotoApp(ctx); } catch { /* the re-wait below reads the outcome */ }
        pr = await probePill(ctx);
      }
      const seen = parseModeLabel(pr.pillText || pr.pillAria || '');
      lastSeen = seen;
      if (modeSatisfied(seen, [], ctx.want)) {
        return { attempts, describe: describeMode(seen), consent };
      }
      const menu = await ev(ctx, P.gwOpenModeMenu, GEMINI_CFG, 60000);
      if (!menu.opened) {
        throw new GwError('mode_unconfirmed', menu.reason || (pr.pillText === null ? 'mode_button_missing' : 'mode_menu_not_opened'), {
          seen: pr, banner: pr.banner, consent,
        });
      }
      const rows = [...(menu.rows || []), ...(menu.subRows || [])];
      lastOptions = rows.map(r => r.text);
      if (modeSatisfied(seen, rows, ctx.want)) {
        return { attempts, describe: describeMode(effectiveSeen(seen, rows, ctx.want)), consent };
      }
      if (attempts === GEMINI_CFG.modeAttempts) break;
      const conf = menuConfirms(rows, ctx.want);
      if (!conf.model && ctx.want.model) {
        const tokens = [...MODELS[ctx.want.model].tokens].sort((a, b) => /\d/.test(b) - /\d/.test(a));
        await ev(ctx, P.gwPickRow, { cfg: GEMINI_CFG, tokens });
        const menu2 = await ev(ctx, P.gwOpenModeMenu, GEMINI_CFG, 60000);
        rows.splice(0, rows.length, ...(menu2.rows || []), ...(menu2.subRows || []));
      }
      const conf2 = menuConfirms(rows, ctx.want);
      if (!conf2.reasoning && ctx.want.reasoning) {
        await ev(ctx, P.gwPickRow, { cfg: GEMINI_CFG, tokens: REASONING[ctx.want.reasoning].tokens });
      }
      attempts++;
      await sleep(400);
    }
    throw new GwError('mode_unconfirmed', 'mode_not_applied', {
      seen: lastSeen, options: lastOptions, consent,
    });
  },

  async submitPrompt(ctx) {
    // Last start-note before anything is sent: the conversation (if
    // any) this page is sitting in now predates the run's submit.
    await noteStartNow(ctx);
    const before = await ev(ctx, P.gwSendState, GEMINI_CFG);
    const focused = await ev(ctx, P.gwFocusEditor, GEMINI_CFG);
    if (!focused) throw new GwError('script_failed', 'editor_not_found');
    const insertBody = (chunks) => `
      for (const ch of ${JSON.stringify(chunks)}) {
        await page.cdp('Input.insertText', { text: ch });
      }
      return true;
    `;
    // Chunk by code POINT, not UTF-16 code unit (2026-12-01, adopted
    // from pickle-ai-gw P5): String.slice() can split a surrogate pair
    // at a chunk boundary and the editor receives U+FFFD in place of
    // an emoji. Array.from iterates code points, so pairs stay whole.
    const cps = Array.from(ctx.prompt);
    const chunks = [];
    for (let i = 0; i < cps.length; i += GEMINI_CFG.chunk) chunks.push(cps.slice(i, i + GEMINI_CFG.chunk).join(''));
    await ctx.daemon.runJson(pageScript(ctx.space, ctx.pageLabel, insertBody(chunks)), { timeoutMs: 30000 });
    const norm = s => String(s || '').replace(/\s+/g, ' ').trim();
    const verify = async () => {
      const got = norm(await ev(ctx, P.gwEditorText, GEMINI_CFG));
      const want = norm(ctx.prompt);
      const ratio = want.length ? got.length / want.length : 1;
      return ratio >= 0.97 && ratio <= 1.03 && got.slice(-30) === want.slice(-30);
    };
    if (!(await verify())) {
      // One full re-insert after clearing; a second mismatch aborts WITHOUT
      // sending — a corrupted prompt must never reach the model.
      await ev(ctx, function gwClearEditor(cfg) {
        const ed = cfg.editorSel.map(s => document.querySelector(s)).find(Boolean);
        if (!ed) return false;
        ed.focus();
        const sel = window.getSelection();
        if (sel) { sel.selectAllChildren(ed); }
        document.execCommand('delete');
        return true;
      }, GEMINI_CFG);
      await ev(ctx, P.gwFocusEditor, GEMINI_CFG);
      await ctx.daemon.runJson(pageScript(ctx.space, ctx.pageLabel, insertBody(chunks)), { timeoutMs: 30000 });
      if (!(await verify())) throw new GwError('script_failed', 'prompt_insert_mismatch');
    }
    // Settle before sending (2026-12-01, adopted from pickle-ai-gw
    // P3): the composer can still be applying the last chunk when the
    // verify read passes, and a send click into a settling editor is
    // swallowed. Wait until the editor length is unchanged across two
    // 250ms samples (max ~2s), then send.
    {
      let prevLen = -1;
      const settleDeadline = Date.now() + 2000;
      while (Date.now() < settleDeadline) {
        const t = await ev(ctx, P.gwEditorText, GEMINI_CFG);
        const len = (t || '').length;
        if (len === prevLen && len > 0) break;
        prevLen = len;
        await sleep(250);
      }
    }
    const clicked = await ev(ctx, P.gwClickSend, GEMINI_CFG);
    if (!clicked) {
      await ctx.daemon.runJson(pageScript(ctx.space, ctx.pageLabel, `await page.press('Enter'); return true;`));
    }
    const deadline = Date.now() + GEMINI_CFG.sendMs;
    while (Date.now() < deadline) {
      const st = await ev(ctx, P.gwSendState, GEMINI_CFG);
      if (st.turns > before.turns || st.stopVisible || (before.editorText && norm(st.editorText) === '')) {
        return { beforeTurns: before.turns };
      }
      await sleep(400);
    }
    // Never re-send: a duplicate question corrupts the conversation record.
    throw new GwError('script_failed', 'send_not_observed');
  },

  async waitForCompletion(ctx, submitted) {
    const deadline = Date.now() + ctx.timeoutMs;
    // Dropped-send early exit (2026-12-01, adopted from pickle-ai-gw
    // P4): when NOTHING has appeared — no new turn beyond the one the
    // submit counted, no answer text, no stop button — for a third of
    // the budget (clamped 8-20s), the app dropped the send and waiting
    // out the full timeout only burns the caller's time. The verdict
    // names it (reason=response_timeout, dropped=1). Any sign of life
    // — a new turn, growing text, the stop button — disables it.
    const droppedMs = Math.min(20000, Math.max(8000, Math.floor(ctx.timeoutMs / 3)));
    let lastLen = -1;
    let lastTurns = -1;
    let lastChangeAt = Date.now();
    let stableSince = null;
    let samples = 0;
    let lastState = null;
    while (Date.now() < deadline) {
      const st = await ev(ctx, P.gwSendState, GEMINI_CFG);
      lastState = st;
      samples++;
      if (st.lastLen !== lastLen || st.turns !== lastTurns) lastChangeAt = Date.now();
      if (st.lastLen !== lastLen) { lastLen = st.lastLen; stableSince = Date.now(); }
      lastTurns = st.turns;
      if (!st.stopVisible && st.lastLen > 0 && stableSince && Date.now() - stableSince >= ctx.stableMs && samples >= 3) {
        return { turns: st.turns, lastLen: st.lastLen };
      }
      const beforeTurns = submitted && typeof submitted.beforeTurns === 'number' ? submitted.beforeTurns : null;
      if (beforeTurns !== null && st.turns <= beforeTurns && st.lastLen === 0 && !st.stopVisible
          && Date.now() - lastChangeAt >= droppedMs) {
        await noteSeenNow(ctx);
        throw new GwError('timeout', 'response_timeout', {
          dropped: 1, turns: st.turns, lastLen: st.lastLen, partialText: null,
        });
      }
      await sleep(ctx.pollMs);
    }
    let partialText = null;
    try {
      const r = await ev(ctx, P.gwSerializeLast, GEMINI_CFG);
      partialText = r && r.tree ? treeToMarkdown(r.tree) : null;
    } catch { /* partial is best-effort */ }
    await noteSeenNow(ctx);
    // The detail carries what the recovery ladder needs to recognize
    // an EMPTY generation (lib/ladder.mjs): no text ever arrived
    // (lastLen), whether generation was still running at the last
    // sample (stopVisible), and how far the turn count moved from
    // the pre-send count (turns vs beforeTurns).
    throw new GwError('timeout', 'completion_timeout', {
      partialText,
      turns: lastState ? lastState.turns : null,
      lastLen,
      stopVisible: lastState ? !!lastState.stopVisible : null,
      beforeTurns: submitted && typeof submitted.beforeTurns === 'number' ? submitted.beforeTurns : null,
    });
  },

  async extractMarkdown(ctx, done) {
    // The conversation this answer lives in was created by this run
    // (or continued — noteSeenChat respects the start set either
    // way). Noted BEFORE the sanity checks so an error-card chat is
    // tracked too: it is still a chat this run created, and the user
    // ruled error-card-only GW chats deletion targets (2026-12-03).
    await noteSeenNow(ctx);
    const r = await ev(ctx, P.gwSerializeLast, GEMINI_CFG);
    if (!r || !r.tree) {
      throw new GwError('empty_response', 'no_response_element', { outside: r ? r.outside : undefined });
    }
    const md = treeToMarkdown(r.tree);
    // Answer sanity (2026-12-01, adopted from pickle-ai-gw extract
    // guards): an app error card, the prompt echoed back, or a UI
    // label scraped as the "answer" must fail here — filed as a
    // successful answer, it poisons every downstream consumer.
    const bad = answerSanity(md, ctx.prompt);
    if (bad === 'app_error_text') {
      // The app itself reported failure and that card was captured as
      // the response. Its own status (app_error), not empty_response:
      // the CLI re-asks in a fresh conversation for this one, because
      // no answer was ever delivered — distinct from re-sending after
      // a successful send, which stays forbidden.
      throw new GwError('app_error', bad, { chars: md.length });
    }
    if (bad) throw new GwError('empty_response', bad, { chars: md.length });
    // A capture drastically shorter than the response length the
    // completion wait observed is a fragment, not an answer
    // (2026-12-02: a 148-byte tail filed as ok).
    const implausible = extractPlausible(md, done && done.lastLen);
    if (implausible) {
      throw new GwError('empty_response', implausible, { chars: md.length, observed: done ? done.lastLen : null });
    }
    return md;
  },

  // Chat cleanup (2026-12-03): delete ONLY the conversations this
  // run created (ctx.chatTracker's created set — see lib/chats.mjs).
  // Runs at the end of the ask, success or failure; the CLI keeps the
  // ask's own verdict and exit code whatever happens here and only
  // reports the outcome. Mechanics follow our 2026-12-03 live
  // measurements: in-page clicks (coordinate clicks never open the
  // ⋯ menu), synchronous page functions with Node-side waits (async
  // in-page polling starves while a menu/dialog is open), up to 3
  // ⋯-open attempts per chat, and deletion believed only after a
  // reload + re-collection shows the id gone (the virtualized
  // sidebar both fakes "gone" and serves cached lists).
  async cleanupChats(ctx) {
    const t = ctx.chatTracker;
    if (!t) return { status: 'skipped_none', deleted: 0, failed: [] };
    // Pre-cleanup re-read: a chat created at the very end of the run
    // may be visible only in the tab's current URL — read it once
    // more before planning (behavior adopted from pickle-ai-gw's
    // chat_cleanup_pre follow-up, re-implemented here).
    await noteSeenNow(ctx);
    const plan = cleanupPlan(t);
    if (plan.status !== 'pending') return { status: plan.status, deleted: 0, failed: [] };
    const attemptFailed = [];
    for (const id of plan.ids) {
      const ok = await this.deleteChatOnce(ctx, id).catch(() => false);
      if (!ok) attemptFailed.push(id);
    }
    try {
      await gotoApp(ctx);
      await sleep(600);
      const after = await ev(ctx, P.gwChatSidebarIds, GEMINI_CFG);
      const out = cleanupOutcome(plan.ids, (after && after.ids) || []);
      return { status: out.status, deleted: out.deleted, failed: out.failed };
    } catch {
      // No ground truth available — fall back to the click attempts.
      const deleted = plan.ids.length - attemptFailed.length;
      return {
        status: deleted === plan.ids.length ? 'deleted' : (deleted > 0 ? 'partial' : 'failed'),
        deleted, failed: attemptFailed,
      };
    }
  },

  // One chat: open its ⋯ menu, click delete, confirm the dialog,
  // then watch the row leave the rendered list. Returns true when
  // the row is gone from the DOM list (final truth is the caller's
  // reload + re-collection, not this).
  async deleteChatOnce(ctx, id) {
    const cfg = GEMINI_CFG;
    for (let attempt = 0; attempt < cfg.chatOpenAttempts; attempt++) {
      if (attempt > 0) {
        // Re-collect (scrolls the list to the top) before retrying —
        // a late-rendering row may simply not have been there.
        try { await ev(ctx, P.gwChatSidebarIds, cfg); } catch { /* retry anyway */ }
        await sleep(cfg.chatPollMs);
      }
      const act = await ev(ctx, P.gwChatRowAction, { cfg, id });
      if (!act || !act.clicked) continue;
      let menu = null;
      const menuDl = Date.now() + cfg.chatMenuWaitMs;
      while (Date.now() < menuDl) {
        menu = await ev(ctx, P.gwChatMenuState, cfg);
        if (menu.open && menu.deletePresent) break;
        await sleep(cfg.chatPollMs);
      }
      if (!menu || !menu.open || !menu.deletePresent) continue;
      const dc = await ev(ctx, P.gwChatClickDelete, cfg);
      if (!dc || !dc.clicked) continue;
      let conf = null;
      const confDl = Date.now() + cfg.chatConfirmWaitMs;
      while (Date.now() < confDl) {
        conf = await ev(ctx, P.gwChatConfirmState, cfg);
        if (conf.open) break;
        await sleep(cfg.chatPollMs);
      }
      if (conf && conf.open) {
        // A dialog without an exact '삭제' button is never pressed —
        // it is offering some other action (skill stop rule).
        if (!conf.hasDelete) return false;
        const cc = await ev(ctx, P.gwChatClickConfirm, cfg);
        if (!cc || !cc.clicked) return false;
      }
      const goneDl = Date.now() + cfg.chatGoneWaitMs;
      while (Date.now() < goneDl) {
        const list = await ev(ctx, P.gwChatSidebarIds, cfg);
        if (list && !(list.ids || []).includes(id)) return true;
        await sleep(cfg.chatPollMs);
      }
    }
    return false;
  },
};
