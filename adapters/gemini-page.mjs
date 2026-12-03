// gemini-page.mjs — functions that run INSIDE the Gemini page.
//
// Every function here is self-contained (no imports, no closure variables):
// the gateway embeds them into daemon scripts via Function#toString and
// the daemon's page.evaluate() executes them in the page. Configuration
// arrives as the single argument (cfg). Selectors live in gemini.mjs's
// GEMINI_CFG so a UI change is a one-place edit.

export function gwProbe(cfg) {
  const $ = (sels) => {
    for (const s of sels) { const el = document.querySelector(s); if (el) return el; }
    return null;
  };
  const $$ = (sels) => {
    for (const s of sels) { const els = document.querySelectorAll(s); if (els.length) return els; }
    return [];
  };
  const pill = $(cfg.pillSel);
  const editor = $(cfg.editorSel);
  const bannerEl = $(cfg.consent.bannerSel);
  const bannerButtons = bannerEl
    ? [...bannerEl.querySelectorAll('button')].map(b => (b.innerText || b.textContent || '').trim()).filter(Boolean)
    : [];
  const loginBtn = [...document.querySelectorAll('a,button')].some(el =>
    /^(로그인|Sign in|Log in)$/i.test((el.innerText || '').trim()));
  const responses = $$(cfg.responseSel);
  return {
    url: location.href,
    isErrorPage: location.protocol === 'chrome-error:',
    title: document.title,
    editorPresent: !!editor,
    pillText: pill ? (pill.innerText || pill.textContent || '').trim() : null,
    pillAria: pill ? pill.getAttribute('aria-label') : null,
    loginFormPresent: location.href.includes('accounts.google.com') || (loginBtn && !editor),
    banner: { present: !!bannerEl, buttons: bannerButtons },
    turns: responses.length,
  };
}

export function gwClickConsent(cfg) {
  const bannerEl = document.querySelector(cfg.consent.bannerSel[0])
    || cfg.consent.bannerSel.slice(1).map(s => document.querySelector(s)).find(Boolean);
  if (!bannerEl) return { found: false, clicked: false, buttons: [] };
  const btns = [...bannerEl.querySelectorAll('button')];
  const labels = btns.map(b => (b.innerText || b.textContent || '').trim());
  const accept = btns.find(b => cfg.consent.accept.some(a =>
    (b.innerText || b.textContent || '').trim() === a));
  if (!accept) return { found: true, clicked: false, reason: 'no_accept', buttons: labels };
  accept.click();
  return { found: true, clicked: true, label: (accept.innerText || '').trim(), buttons: labels };
}

export async function gwOpenModeMenu(cfg) {
  // The redesigned pill renders a beat after the editor — on a cold
  // load a long beat: measured 11-17s after navigation completed
  // (2026-12-02; pickle-ai-gw measured ~20s on 2026-12-01) while the
  // editor paints almost immediately. Poll for cfg.pillWaitMs before
  // calling the pill missing; the old fixed 10s window made
  // mode_button_missing a coin flip on cold loads.
  const vis = (el) => !!(el && (el.offsetParent !== null || el.getClientRects().length));
  let pill = null;
  const pillDeadline = Date.now() + (cfg.pillWaitMs || 10000);
  while (Date.now() < pillDeadline) {
    const found = cfg.pillSel.flatMap(s => [...document.querySelectorAll(s)]);
    pill = found.find(vis) || found[0] || null;
    if (pill) break;
    await new Promise(r => setTimeout(r, 250));
  }
  if (!pill) return { opened: false, reason: 'mode_button_missing', rows: [], subRows: [] };
  const rowSel = cfg.menuRowSel.join(',');
  const readRows = () => [...document.querySelectorAll(rowSel)]
    .filter(el => el.offsetParent !== null || el.getClientRects().length)
    .map(el => ({
      text: (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim(),
      selected: el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-selected') === 'true'
        || !!el.querySelector('[aria-checked="true"], .selected, [data-selected="true"]')
        || /✓|check/i.test(el.querySelector('mat-icon, .check')?.textContent || ''),
    })).filter(r => r.text);
  let rows = [];
  // A click that lands while the pill is still settling can be
  // swallowed and no menu paints — click once more before giving up,
  // and say so (mode_menu_not_opened) instead of blaming the button.
  for (let clickTry = 0; clickTry < 2 && !rows.length; clickTry++) {
    pill.click();
    const deadline = Date.now() + cfg.menuMs;
    while (Date.now() < deadline) {
      rows = readRows();
      if (rows.length) break;
      await new Promise(r => setTimeout(r, 150));
    }
  }
  if (!rows.length) return { opened: false, reason: 'mode_menu_not_opened', rows: [], subRows: [] };
  // Reasoning may live behind a submenu trigger (e.g. '사고 수준').
  let subRows = [];
  const trigger = [...document.querySelectorAll(rowSel)].find(el =>
    cfg.reasoningTriggerTexts.some(t => (el.innerText || '').includes(t)));
  if (trigger) {
    trigger.click();
    const dl2 = Date.now() + cfg.menuMs;
    while (Date.now() < dl2) {
      await new Promise(r => setTimeout(r, 150));
      const els = [...document.querySelectorAll(rowSel)]
        .filter(el => el.offsetParent !== null || el.getClientRects().length);
      const now = els.map(el => ({
        text: (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim(),
        selected: el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-selected') === 'true',
      })).filter(r => r.text);
      const fresh = now.filter(r => !rows.some(x => x.text === r.text));
      if (fresh.length) { subRows = fresh; break; }
    }
  }
  return { opened: rows.length > 0, rows, subRows };
}

export function gwPickRow(arg) {
  const { cfg, tokens } = arg;
  const rowSel = cfg.menuRowSel.join(',');
  const els = [...document.querySelectorAll(rowSel)]
    .filter(el => el.offsetParent !== null || el.getClientRects().length);
  const el = els.find(e => tokens.some(t => (e.innerText || e.textContent || '').includes(t)));
  if (!el) return { clicked: false, options: els.map(e => (e.innerText || '').replace(/\s+/g, ' ').trim()).filter(Boolean) };
  el.scrollIntoView({ block: 'center' });
  el.click();
  return { clicked: true, text: (el.innerText || '').replace(/\s+/g, ' ').trim() };
}

export function gwFocusEditor(cfg) {
  const ed = cfg.editorSel.map(s => document.querySelector(s)).find(Boolean);
  if (!ed) return false;
  ed.focus();
  const sel = window.getSelection();
  if (sel) { sel.selectAllChildren(ed); sel.collapseToEnd(); }
  return document.activeElement === ed || ed.contains(document.activeElement);
}

export function gwEditorText(cfg) {
  const ed = cfg.editorSel.map(s => document.querySelector(s)).find(Boolean);
  return ed ? (ed.innerText || ed.textContent || '') : null;
}

export function gwSendState(cfg) {
  const resp = (() => {
    for (const s of cfg.responseSel) { const els = document.querySelectorAll(s); if (els.length) return els; }
    return [];
  })();
  const stop = cfg.stopSel.map(s => document.querySelector(s)).find(Boolean);
  const ed = cfg.editorSel.map(s => document.querySelector(s)).find(Boolean);
  const last = resp.length ? resp[resp.length - 1] : null;
  return {
    turns: resp.length,
    stopVisible: !!stop,
    editorText: ed ? (ed.innerText || '') : '',
    lastLen: last ? (last.innerText || '').length : 0,
  };
}

export function gwSerializeLast(cfg) {
  const SKIP = { SCRIPT: 1, STYLE: 1, BUTTON: 1, SVG: 1, INPUT: 1, TEXTAREA: 1, SELECT: 1, NOSCRIPT: 1 };
  const LANG_ALIASES = { python: 'python', javascript: 'javascript', typescript: 'typescript', 'c++': 'cpp', 'c#': 'csharp', shell: 'bash', bash: 'bash', json: 'json', html: 'html', css: 'css', java: 'java', go: 'go', rust: 'rust', sql: 'sql' };
  function ser(node) {
    if (node.nodeType === 3) return { tag: '#text', text: node.nodeValue || '' };
    if (node.nodeType !== 1) return null;
    const tag = node.tagName;
    if (SKIP[tag]) return null;
    // Screen-reader-only subtrees (2026-12-01, measured live): the
    // response carries an H6.cdk-visually-hidden announcer label
    // ("Gemini의 응답") that serialized as a junk prefix glued to
    // the answer text. What a sighted reader never sees is not part
    // of the answer. (Class-token check, not a regex: no escapes to
    // get wrong.)
    const cls = String(node.className || '').split(' ');
    if (cls.includes('cdk-visually-hidden') || cls.includes('visually-hidden') || cls.includes('sr-only')) return null;
    const out = { tag, children: [] };
    // <code-block> custom element (2026-12-01, adopted from
    // pickle-ai-gw's extract fix): Gemini renders code answers as a
    // <code-block> element wrapping a decoration header (the language
    // label) and a <pre>. Mark it as a code block node so dom2md
    // emits a fence with the language — flattened through the generic
    // path it came out as a stray label line plus inline code.
    if (tag.includes('-')) {
      const pre = node.querySelector('pre');
      if (pre) {
        let lang = '';
        const codeEl = pre.querySelector('code');
        const m = /language-([\w+-]+)/.exec(codeEl ? (codeEl.className || '') : '');
        if (m) lang = m[1].toLowerCase();
        if (!lang) {
          const label = node.querySelector('.code-block-decoration span, .code-block-decoration');
          const lt = label ? (label.textContent || '').trim().toLowerCase() : '';
          if (lt && lt in LANG_ALIASES) lang = LANG_ALIASES[lt];
        }
        out.codeBlock = { lang, text: (pre.textContent || '').replace(/\n$/, '') };
        return out;
      }
    }
    if (tag === 'A' && node.getAttribute('href')) out.attrs = { href: node.getAttribute('href') };
    for (let i = 0; i < node.childNodes.length; i++) {
      const c = ser(node.childNodes[i]);
      if (c) out.children.push(c);
    }
    return out;
  }
  // Containment guard (same adoption): the fallback response
  // selectors also match date chips and templates that carry
  // .markdown / message-content classes. Only an element that IS a
  // <model-response> or sits inside one is an answer; the rest are
  // counted as `outside` and skipped, never silently filed as a reply.
  let resp = [];
  let outside = 0;
  for (const s of cfg.responseSel) {
    const els = [...document.querySelectorAll(s)];
    if (!els.length) continue;
    const ok = els.filter(el => el.tagName === 'MODEL-RESPONSE' || el.closest('model-response'));
    outside += els.length - ok.length;
    if (ok.length) { resp = ok; break; }
  }
  if (!resp.length) return { tree: null, outside };
  return { tree: ser(resp[resp.length - 1]), outside };
}

export function gwClickSend(cfg) {
  const btn = cfg.sendSel.map(s => document.querySelector(s)).find(b => b && !b.disabled);
  if (!btn) return false;
  btn.click();
  return true;
}

export function gwLocation(cfg) {
  return { url: location.href };
}

// --- Chat cleanup (2026-12-03) -------------------------------------
// Selectors and mechanics follow OUR live measurements of
// SIDE-NAVIGATION-V2 (gemini-chat-cleanup skill, 2026-12-03), not any
// other build's: the actions menu is
// .mat-mdc-menu-panel.conversation-actions-menu and its delete entry
// is button[data-test-id="delete-button"]; gem-popover-menu is an
// empty shell in this UI and must NOT be selected. All functions are
// synchronous on purpose: with a menu or dialog open, in-page async
// polling starves and times out — the Node side orchestrates waits
// between these small clicks.

export function gwChatSidebarIds(cfg) {
  // The list is virtualized; the newest conversations render at the
  // top. Scroll the list container back to the top, then collect the
  // conversation ids currently rendered.
  const nav = document.querySelector('side-navigation, [data-test-id="side-navigation"], nav');
  if (nav) {
    const scrollables = [nav, ...nav.querySelectorAll('*')]
      .filter(el => el.scrollHeight > el.clientHeight + 4);
    if (scrollables.length) scrollables[0].scrollTop = 0;
  }
  const ids = [];
  for (const a of document.querySelectorAll(cfg.chatRowLinkSel)) {
    const m = /\/app\/([A-Za-z0-9_-]+)/.exec(a.getAttribute('href') || '');
    if (m && !ids.includes(m[1])) ids.push(m[1]);
  }
  return { ids };
}

export function gwChatRowAction(arg) {
  const { cfg, id } = arg;
  const anchors = [...document.querySelectorAll(cfg.chatRowLinkSel)];
  const a = anchors.find(x => {
    const m = /\/app\/([A-Za-z0-9_-]+)/.exec(x.getAttribute('href') || '');
    return m && m[1] === id;
  });
  if (!a) return { found: false, clicked: false, reason: 'row_missing', labels: [] };
  // Climb to the row container (the first ancestor holding buttons).
  let row = a;
  for (let i = 0; i < 8 && row.parentElement; i++) {
    row = row.parentElement;
    if (row.querySelectorAll('button').length) break;
  }
  // The ⋯ button reveals on hover; a coordinate click does not open
  // this menu at all (2026-12-03) — hover by events, click in-page.
  row.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  row.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
  const btns = [...row.querySelectorAll('button')];
  const score = (b) => {
    const s = `${b.getAttribute('aria-label') || ''} ${b.getAttribute('data-test-id') || ''} ${b.textContent || ''}`;
    if (/옵션|더보기|more options|more_vert|action|menu/i.test(s)) return 2;
    if (/⋯|\.\.\./.test(s)) return 1;
    return 0;
  };
  btns.sort((x, y) => score(y) - score(x));
  const labels = btns.map(b => (b.getAttribute('aria-label') || b.textContent || '').trim()).filter(Boolean);
  if (!btns.length) return { found: true, clicked: false, reason: 'no_button', labels };
  btns[0].click();
  return { found: true, clicked: true, reason: null, labels };
}

export function gwChatMenuState(cfg) {
  const panel = document.querySelector(cfg.chatMenuPanelSel);
  if (!panel) return { open: false, deletePresent: false, sample: null };
  return {
    open: true,
    deletePresent: !!panel.querySelector(cfg.chatDeleteBtnSel),
    sample: (panel.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 120),
  };
}

export function gwChatClickDelete(cfg) {
  const panel = document.querySelector(cfg.chatMenuPanelSel);
  const del = panel && panel.querySelector(cfg.chatDeleteBtnSel);
  if (!del) return { clicked: false };
  del.click();
  return { clicked: true };
}

export function gwChatConfirmState(cfg) {
  const dlg = document.querySelector(cfg.chatDialogSel);
  if (!dlg) return { open: false, labels: [], hasDelete: false };
  const labels = [...dlg.querySelectorAll('button')]
    .map(b => (b.innerText || b.textContent || '').trim()).filter(Boolean);
  return { open: true, labels, hasDelete: labels.some(t => t === '삭제' || t === 'Delete') };
}

export function gwChatClickConfirm(cfg) {
  const dlg = document.querySelector(cfg.chatDialogSel);
  if (!dlg) return { clicked: false, reason: 'no_dialog' };
  // Only an exact '삭제'/'Delete' label may be pressed — a dialog
  // offering anything else (share, archive, ...) is left alone
  // (gemini-chat-cleanup skill stop rule).
  const btn = [...dlg.querySelectorAll('button')].find(b => {
    const t = (b.innerText || b.textContent || '').trim();
    return t === '삭제' || t === 'Delete';
  });
  if (!btn) return { clicked: false, reason: 'no_delete_label' };
  btn.click();
  return { clicked: true, reason: null };
}
