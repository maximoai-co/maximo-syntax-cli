/**
 * Scripts the Browser tool runs inside the page.
 *
 * The snapshot is a compact outline in document order: headings, text blocks
 * and one line per interactive element with a stable ref (`e12 button "Save"`).
 * Refs live in a page-side Map of WeakRefs, so the page's DOM is never
 * modified. When the page is bigger than the budget, the outline starts at the
 * current scroll position and says how much is above and below.
 */

export type SnapshotItem = { line: string; y: number; kind: 'ref' | 'text' | 'heading' }

export type PageSnapshot = {
  title: string
  url: string
  items: SnapshotItem[]
  scrollY: number
  viewportHeight: number
  pageHeight: number
}

/** Expression that defines window.__msc once per document and returns nothing. */
export const INSTALL = String.raw`(() => {
if (window.__msc) return;
const refs = new Map();
const ids = new WeakMap();
let seq = 0;
const ROLES = new Set(['button','link','checkbox','radio','tab','menuitem','menuitemcheckbox','menuitemradio','switch','option','combobox','textbox','searchbox','slider','spinbutton','treeitem','listbox']);
const SKIP = new Set(['SCRIPT','STYLE','NOSCRIPT','TEMPLATE','svg','SVG','CANVAS','IFRAME','HEAD','META','LINK','IMG','PICTURE','VIDEO','AUDIO','OBJECT','EMBED']);
const BLOCK = new Set('ADDRESS ARTICLE ASIDE BLOCKQUOTE DD DETAILS DIALOG DIV DL DT FIELDSET FIGCAPTION FIGURE FOOTER FORM HEADER HR LI MAIN NAV OL P PRE SECTION TABLE TBODY THEAD TFOOT TR TD TH UL BR CAPTION LEGEND'.split(' '));
const clean = s => (s || '').replace(/\s+/g, ' ').trim();
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const isInteractive = el => {
  const tag = el.tagName, role = el.getAttribute('role');
  if (role && ROLES.has(role)) return true;
  if (tag === 'A') return el.hasAttribute('href');
  if (tag === 'BUTTON' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'SUMMARY') return true;
  if (tag === 'INPUT') return el.type !== 'hidden';
  if (el.isContentEditable && !(el.parentElement && el.parentElement.isContentEditable)) return true;
  if (el.hasAttribute('onclick')) return true;
  return false;
};
const roleOf = el => {
  const r = el.getAttribute('role'); if (r) return r;
  const tag = el.tagName;
  if (tag === 'A') return 'link';
  if (tag === 'BUTTON' || tag === 'SUMMARY') return 'button';
  if (tag === 'SELECT') return 'combobox';
  if (tag === 'TEXTAREA') return 'textbox';
  if (tag === 'INPUT') {
    const t = el.type;
    if (t === 'checkbox' || t === 'radio') return t;
    if (t === 'submit' || t === 'button' || t === 'reset' || t === 'image') return 'button';
    if (t === 'search') return 'searchbox';
    if (t === 'range') return 'slider';
    return t === 'text' ? 'textbox' : t;
  }
  if (el.isContentEditable) return 'textbox';
  return 'button';
};
const labelOf = el => {
  let s = el.getAttribute('aria-label');
  if (!s) { const l = el.getAttribute('aria-labelledby'); if (l) s = l.split(/\s+/).map(id => (document.getElementById(id) || {}).innerText || '').join(' '); }
  if (!s && el.labels && el.labels.length) s = el.labels[0].innerText;
  const tag = el.tagName;
  if (!s && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') s = el.innerText;
  if (!clean(s)) {
    const img = el.querySelector && el.querySelector('img[alt],[aria-label]');
    s = el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('alt') || (img && (img.getAttribute('alt') || img.getAttribute('aria-label'))) || el.getAttribute('name') || '';
  }
  if (!clean(s) && tag === 'INPUT' && (el.type === 'submit' || el.type === 'button')) s = el.value;
  return cut(clean(s), 80);
};
const visible = el => {
  if (el.getAttribute('aria-hidden') === 'true') return false;
  if (el.checkVisibility) return el.checkVisibility({ checkVisibilityCSS: true, visibilityProperty: true });
  const cs = getComputedStyle(el); return cs.display !== 'none' && cs.visibility !== 'hidden';
};
const refOf = el => {
  let r = ids.get(el);
  if (!r) { r = 'e' + (++seq); ids.set(el, r); refs.set(r, new WeakRef(el)); }
  return r;
};
const describe = el => {
  const tag = el.tagName;
  let line = refOf(el) + ' ' + roleOf(el);
  const lab = labelOf(el); if (lab) line += ' "' + lab.replace(/"/g, "'") + '"';
  if (tag === 'INPUT' || tag === 'TEXTAREA') {
    const t = el.type;
    if (t === 'checkbox' || t === 'radio') { if (el.checked) line += ' checked'; }
    else if (t === 'password') { if (el.value) line += ' value=•••'; }
    else if (t !== 'submit' && t !== 'button' && el.value) line += ' value="' + cut(clean(el.value), 60).replace(/"/g, "'") + '"';
  }
  if (tag === 'SELECT') { const o = el.selectedOptions && el.selectedOptions[0]; if (o) line += ' value="' + cut(clean(o.text), 40) + '"'; line += ' (' + el.options.length + ' options)'; }
  if (el.getAttribute('aria-checked') === 'true') line += ' checked';
  const ex = el.getAttribute('aria-expanded'); if (ex) line += ex === 'true' ? ' expanded' : ' collapsed';
  if (el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-current') === 'page') line += ' selected';
  if (el.disabled || el.getAttribute('aria-disabled') === 'true') line += ' disabled';
  if (document.activeElement === el && ((tag === 'INPUT' && !/^(checkbox|radio|submit|button|reset|image)$/.test(el.type)) || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable)) line += ' focused';
  return line;
};
const snapshot = () => {
  const items = [];
  let buf = '', lastY = 0, prefix = '';
  const flush = () => {
    const t = clean(buf); buf = '';
    if (t) items.push({ line: cut(t, 300), y: lastY, kind: 'text' });
  };
  const yOf = el => { const r = el.getBoundingClientRect(); return r.top + window.scrollY; };
  const walk = root => {
    for (let n = root.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3) { buf += n.nodeValue; continue; }
      if (n.nodeType !== 1) continue;
      const el = n, tag = el.tagName;
      if (SKIP.has(tag) || !visible(el)) continue;
      if (isInteractive(el)) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0 && tag !== 'INPUT') { walk(el); continue; }
        flush(); lastY = r.top + window.scrollY;
        items.push({ line: prefix + describe(el), y: lastY, kind: 'ref' }); prefix = '';
        continue;
      }
      const h = /^H([1-6])$/.exec(tag);
      if (h) {
        flush(); lastY = yOf(el);
        if (el.querySelector('a[href],button,input,[role=button],[role=link]')) { prefix = '#'.repeat(+h[1]) + ' '; walk(el); flush(); prefix = ''; }
        else { const t = clean(el.innerText); if (t) items.push({ line: '#'.repeat(+h[1]) + ' ' + cut(t, 150), y: lastY, kind: 'heading' }); }
        continue;
      }
      const block = BLOCK.has(tag);
      if (block) { flush(); lastY = yOf(el); }
      if (el.shadowRoot) walk(el.shadowRoot);
      walk(el);
      if (block) flush();
    }
  };
  walk(document.body || document.documentElement);
  flush();
  return {
    title: document.title, url: location.href, items,
    scrollY: Math.round(window.scrollY), viewportHeight: window.innerHeight,
    pageHeight: Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0),
  };
};
const get = ref => {
  const w = refs.get(ref); const el = w && w.deref();
  if (!el || !el.isConnected) throw new Error('Element ' + ref + ' is gone from the page. Take a new snapshot and use its refs.');
  return el;
};
const settle = (maxMs, quietMs) => new Promise(resolve => {
  let timer;
  const done = v => { obs.disconnect(); clearTimeout(timer); clearTimeout(cap); resolve(v); };
  const obs = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(() => done(true), quietMs); });
  obs.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  timer = setTimeout(() => done(true), quietMs);
  const cap = setTimeout(() => done(false), maxMs);
});
const point = ref => {
  const el = get(ref);
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  let covered = '';
  const hit = document.elementFromPoint(x, y);
  if (hit && hit !== el && !el.contains(hit) && !hit.contains(el)) covered = hit.tagName.toLowerCase() + (hit.id ? '#' + hit.id : '') + (typeof hit.className === 'string' && hit.className ? '.' + hit.className.split(/\s+/)[0] : '');
  return { x, y, w: r.width, h: r.height, covered };
};
const focusForTyping = (ref, clear) => {
  const el = get(ref);
  el.scrollIntoView({ block: 'center', behavior: 'instant' });
  el.focus();
  if (clear) {
    if (typeof el.select === 'function' && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) {
      try { el.select(); } catch { el.value = ''; }
    } else if (el.isContentEditable) {
      const range = document.createRange(); range.selectNodeContents(el);
      const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
    }
  } else {
    try { if (typeof el.setSelectionRange === 'function') el.setSelectionRange(el.value.length, el.value.length); } catch {}
    if (el.isContentEditable) { const range = document.createRange(); range.selectNodeContents(el); range.collapse(false); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range); }
  }
  return document.activeElement === el || el.contains(document.activeElement);
};
const choose = (ref, value) => {
  const el = get(ref);
  if (el.tagName !== 'SELECT') throw new Error(ref + ' is not a <select>; click it and pick the option instead.');
  const want = String(value).toLowerCase();
  const opts = [...el.options];
  const o = opts.find(o => o.value === value) || opts.find(o => clean(o.text).toLowerCase() === want) || opts.find(o => clean(o.text).toLowerCase().includes(want));
  if (!o) throw new Error('No option "' + value + '". Options: ' + opts.slice(0, 30).map(o => clean(o.text)).join(' | '));
  el.value = o.value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return clean(o.text);
};
const text = ref => {
  const el = ref ? get(ref) : (document.body || document.documentElement);
  return (el.innerText || '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
};
window.__msc = { snapshot, get, settle, point, focusForTyping, choose, text };
})()`
