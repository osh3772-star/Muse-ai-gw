// dom2md.mjs — serialized DOM tree -> Markdown.
//
// The page side serializes a response element into a plain JSON tree
// ({tag, attrs, text, children}); this module converts the tree to
// Markdown in Node, where the conversion rules are unit-tested without a
// browser. Keeping conversion out of the page means selector changes never
// touch these rules and vice versa.

const BLOCK = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'LI', 'TR', 'BLOCKQUOTE', 'PRE',
  'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TABLE', 'UL', 'OL', 'HR']);
const SKIP = new Set(['SCRIPT', 'STYLE', 'BUTTON', 'SVG', 'IMG', 'INPUT', 'TEXTAREA', 'SELECT']);

function inlineText(node) {
  if (!node) return '';
  if (node.tag === '#text') return node.text || '';
  if (SKIP.has(node.tag)) return '';
  const inner = (node.children || []).map(inlineText).join('');
  switch (node.tag) {
    case 'STRONG': case 'B': return inner.trim() ? `**${inner.trim()}**` : '';
    case 'EM': case 'I': return inner.trim() ? `*${inner.trim()}*` : '';
    case 'CODE': return inner.trim() ? '`' + inner.trim() + '`' : '';
    case 'A': {
      const href = node.attrs && node.attrs.href;
      const t = inner.trim();
      if (!t) return '';
      return href && !href.startsWith('javascript:') ? `[${t}](${href})` : t;
    }
    case 'BR': return '\n';
    default: return inner;
  }
}

function renderList(node, depth) {
  const ordered = node.tag === 'OL';
  const lines = [];
  let i = 1;
  for (const li of node.children || []) {
    if (li.tag !== 'LI') continue;
    const marker = ordered ? `${i++}.` : '-';
    const own = [];
    const nested = [];
    for (const child of li.children || []) {
      if (child.tag === 'UL' || child.tag === 'OL') nested.push(child);
      else own.push(child.tag === '#text' ? child.text || '' : inlineText(child));
    }
    const text = own.join('').replace(/\s+/g, ' ').trim();
    lines.push(`${'  '.repeat(depth)}${marker} ${text}`);
    for (const n of nested) lines.push(...renderList(n, depth + 1));
  }
  return lines;
}

function renderTable(node) {
  const rows = [];
  const walk = (n) => {
    if (!n) return;
    if (n.tag === 'TR') {
      const cells = (n.children || [])
        .filter(c => c.tag === 'TD' || c.tag === 'TH')
        .map(c => inlineText(c).replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim());
      if (cells.length) rows.push(cells);
      return;
    }
    (n.children || []).forEach(walk);
  };
  walk(node);
  if (!rows.length) return '';
  const width = Math.max(...rows.map(r => r.length));
  const norm = rows.map(r => { const c = [...r]; while (c.length < width) c.push(''); return c; });
  const out = [`| ${norm[0].join(' | ')} |`, `| ${norm[0].map(() => '---').join(' | ')} |`];
  for (const r of norm.slice(1)) out.push(`| ${r.join(' | ')} |`);
  return out.join('\n');
}

function renderBlock(node, out) {
  const tag = node.tag;
  if (SKIP.has(tag)) return;
  if (tag === '#text') {
    const t = (node.text || '').replace(/\s+/g, ' ').trim();
    if (t) out.push(t);
    return;
  }
  if (/^H[1-6]$/.test(tag)) {
    const t = inlineText(node).replace(/\s+/g, ' ').trim();
    if (t) out.push(`${'#'.repeat(Number(tag[1]))} ${t}`);
    return;
  }
  if (tag === 'PRE') {
    const code = (node.children || []).map(c => c.tag === '#text' ? c.text || '' : inlineText(c)).join('');
    out.push('```\n' + code.replace(/\n$/, '') + '\n```');
    return;
  }
  if (node.codeBlock) {
    // A <code-block> component node from the serializer: fence with
    // the language the header declared (2026-12-01).
    out.push('```' + (node.codeBlock.lang || '') + '\n' + String(node.codeBlock.text || '').replace(/\n$/, '') + '\n```');
    return;
  }
  if (tag === 'UL' || tag === 'OL') { const lines = renderList(node, 0); if (lines.length) out.push(lines.join('\n')); return; }
  if (tag === 'TABLE') { const t = renderTable(node); if (t) out.push(t); return; }
  if (tag === 'BLOCKQUOTE') {
    const inner = [];
    (node.children || []).forEach(c => renderBlock(c, inner));
    const body = inner.join('\n\n');
    if (body) out.push(body.split('\n').map(l => `> ${l}`).join('\n'));
    return;
  }
  if (tag === 'HR') { out.push('---'); return; }
  if (BLOCK.has(tag)) {
    // A block container: if it has block children, recurse; else inline.
    const hasBlockChild = (node.children || []).some(c => BLOCK.has(c.tag));
    if (hasBlockChild) (node.children || []).forEach(c => renderBlock(c, out));
    else {
      const t = inlineText(node).replace(/[ \t]+/g, ' ').trim();
      if (t) out.push(t);
    }
    return;
  }
  const t = inlineText(node).replace(/[ \t]+/g, ' ').trim();
  if (t) out.push(t);
}

export function treeToMarkdown(tree) {
  if (!tree) return '';
  const out = [];
  renderBlock(tree, out);
  return out.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}

// Source of the page-side serializer. It is embedded into evaluate() calls
// as a string so the exact same code runs in tests (against a fake DOM)
// and in the browser. It must stay self-contained: no closure references.
export const SERIALIZE_FN_SRC = `function gwSerialize(root) {
  var SKIP = { SCRIPT: 1, STYLE: 1, BUTTON: 1, SVG: 1, INPUT: 1, TEXTAREA: 1, SELECT: 1, NOSCRIPT: 1 };
  var LANG_ALIASES = { python: 'python', javascript: 'javascript', typescript: 'typescript', 'c++': 'cpp', 'c#': 'csharp', shell: 'bash', bash: 'bash', json: 'json', html: 'html', css: 'css', java: 'java', go: 'go', rust: 'rust', sql: 'sql' };
  function ser(node) {
    if (node.nodeType === 3) return { tag: '#text', text: node.nodeValue || '' };
    if (node.nodeType !== 1) return null;
    var tag = node.tagName;
    if (SKIP[tag]) return null;
    var cls = String(node.className || '').split(' ');
    if (cls.indexOf('cdk-visually-hidden') >= 0 || cls.indexOf('visually-hidden') >= 0 || cls.indexOf('sr-only') >= 0) return null;
    var out = { tag: tag, children: [] };
    if (tag.indexOf('-') >= 0) {
      var pre = node.querySelector('pre');
      if (pre) {
        var lang = '';
        var codeEl = pre.querySelector('code');
        var m = /language-([\\w+-]+)/.exec(codeEl ? (codeEl.className || '') : '');
        if (m) lang = m[1].toLowerCase();
        if (!lang) {
          var label = node.querySelector('.code-block-decoration span, .code-block-decoration');
          var lt = label ? (label.textContent || '').trim().toLowerCase() : '';
          if (lt && lt in LANG_ALIASES) lang = LANG_ALIASES[lt];
        }
        out.codeBlock = { lang: lang, text: (pre.textContent || '').replace(/\\n$/, '') };
        return out;
      }
    }
    if (tag === 'A' && node.getAttribute('href')) out.attrs = { href: node.getAttribute('href') };
    for (var i = 0; i < node.childNodes.length; i++) {
      var c = ser(node.childNodes[i]);
      if (c) out.children.push(c);
    }
    return out;
  }
  return ser(root);
}`;
