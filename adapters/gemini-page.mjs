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
