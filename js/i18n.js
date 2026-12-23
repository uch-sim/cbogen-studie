// Language switch German ↔ English for the whole page. The program keeps
// writing its German texts; this module translates what appears on the page
// (text nodes, tooltips, placeholders, dialogs) and puts the German back when
// switching again. Logic and stored study data stay German, the record only
// notes which language was used.
import { EN, EN_EXTRA } from './i18n-en.js';

const KEY = 'cbs-lang';
let lang = 'de';
try { lang = localStorage.getItem(KEY) === 'en' ? 'en' : 'de'; } catch (e) { /* private mode */ }
export const getLang = () => lang;
window.getLang = getLang;

const LETTER = /[A-Za-zÄÖÜäöüß]/;
const norm = (s) => s.replace(/\s+/g, ' ').trim();
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const exact = new Map();
for (const src of [EN, EN_EXTRA]) for (const [k, v] of Object.entries(src)) exact.set(norm(k), v);
// keys with placeholders {0}, {1} … become patterns (the parts in between are fixed text)
const tmpls = [];
for (const [k, v] of exact) {
  if (!/\{\d+\}/.test(k)) continue;
  const idx = [...k.matchAll(/\{(\d+)\}/g)].map((m) => +m[1]);
  const re = new RegExp('^' + k.split(/\{\d+\}/).map(esc).join('(.+?)') + '$', 's');
  tmpls.push({ re, idx, out: v, fixed: k.replace(/\{\d+\}/g, '').length });
}
tmpls.sort((a, b) => b.fixed - a.fixed);
// fallback for texts put together from pieces: known phrases inside a text
const phrases = [...exact.keys()].filter((k) => !/\{\d+\}/.test(k) && k.length >= 5).sort((a, b) => b.length - a.length);
const bigRe = phrases.length ? new RegExp('(^|[^A-Za-zÄÖÜäöüß])(' + phrases.map(esc).join('|') + ')(?=$|[^A-Za-zÄÖÜäöüß])', 'g') : null;

const cache = new Map();
function lookup(t) {
  if (exact.has(t)) return exact.get(t);
  for (const T of tmpls) {
    const m = t.match(T.re);
    if (m) return T.out.replace(/\{(\d+)\}/g, (_, n) => { const g = m[1 + T.idx.indexOf(+n)]; if (g == null) return ''; const x = lookup(norm(g)); return x == null ? g : x; });
  }
  if (!bigRe) return null;
  let hit = false;
  const u = t.replace(bigRe, (all, pre, ph) => { hit = true; return pre + exact.get(ph); });
  return hit ? u : null;
}
export function tr(s) {
  if (lang !== 'en' || s == null) return s;
  const t = norm(String(s));
  if (!t || !LETTER.test(t)) return s;
  let r = cache.get(t);
  if (r === undefined) { r = lookup(t); cache.set(t, r); }
  if (r == null) return s;
  const lead = String(s).match(/^\s*/)[0], trail = String(s).match(/\s*$/)[0];
  return lead + r + trail;
}
window.tr = tr;

// ---------- page ----------
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE', 'PRE', 'NOSCRIPT']);
const ATTRS = ['title', 'placeholder', 'aria-label'];
const skipEl = (el) => !el || (el.closest && el.closest('[translate="no"], textarea, script, style'));
function doText(n) {
  const p = n.parentElement;
  if (!p || SKIP.has(p.tagName) || skipEl(p)) return;
  const v = n.nodeValue;
  if (n.__en !== undefined && v === n.__en) { if (lang === 'de') { n.__en = undefined; n.nodeValue = n.__de; } return; }
  n.__de = v; n.__en = undefined;
  if (lang !== 'en') return;
  const t = tr(v);
  if (t !== v) { n.__en = t; n.nodeValue = t; }
}
function doAttrs(el) {
  if (skipEl(el) && el.tagName !== 'TEXTAREA') return;
  const store = el.__i18n || (el.__i18n = {});
  for (const a of ATTRS) {
    if (!el.hasAttribute(a)) continue;
    const v = el.getAttribute(a), s = store[a];
    if (s && v === s.en) { if (lang === 'de') { store[a] = null; el.setAttribute(a, s.de); } continue; }
    store[a] = { de: v, en: undefined };
    if (lang !== 'en') continue;
    const t = tr(v);
    if (t !== v) { store[a].en = t; el.setAttribute(a, t); }
  }
}
function walk(root) {
  if (root.nodeType === 3) return doText(root);
  if (root.nodeType !== 1) return;
  if (SKIP.has(root.tagName) && root.tagName !== 'TEXTAREA') return;
  doAttrs(root);
  if (root.tagName === 'TEXTAREA') return;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  let n;
  while ((n = w.nextNode())) { if (n.nodeType === 3) doText(n); else doAttrs(n); }
}
let busy = false;
const obs = new MutationObserver((list) => {
  if (busy) return;
  busy = true;
  try {
    for (const m of list) {
      if (m.type === 'characterData') doText(m.target);
      else if (m.type === 'attributes') doAttrs(m.target);
      else for (const n of m.addedNodes) walk(n);
    }
  } finally { busy = false; }
});
function title() {
  const t = document.querySelector('title');
  if (!t) return;
  if (!t.__de || (t.textContent !== t.__en)) t.__de = t.textContent;
  const v = lang === 'en' ? tr(t.__de) : t.__de;
  t.__en = v; if (t.textContent !== v) t.textContent = v;
}

export function setLang(l) {
  lang = l === 'en' ? 'en' : 'de';
  try { localStorage.setItem(KEY, lang); } catch (e) { /* ignore */ }
  document.documentElement.lang = lang;
  busy = true;
  try { walk(document.body); title(); } finally { busy = false; }
  obs.takeRecords();
  for (const b of document.querySelectorAll('[data-lang-toggle]')) label(b);
  window.dispatchEvent(new CustomEvent('langchange', { detail: lang }));
}
function label(b) { b.textContent = lang === 'en' ? 'Deutsch' : 'English'; b.title = lang === 'en' ? 'Auf Deutsch umstellen' : 'Switch to English'; }

// dialogs of the browser
for (const k of ['alert', 'confirm', 'prompt']) {
  const f = window[k] && window[k].bind(window);
  if (f) window[k] = (msg, ...r) => f(tr(msg), ...r);
}

// language button in the header; any element with data-lang-toggle switches too
function addButton() {
  const bar = document.querySelector('header .actions');
  if (bar && !document.getElementById('btnLang')) {
    const b = document.createElement('button');
    b.id = 'btnLang'; b.type = 'button'; b.setAttribute('translate', 'no'); b.setAttribute('data-lang-toggle', '');
    bar.append(b);
  }
}
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-lang-toggle]');
  if (b) { e.preventDefault(); setLang(lang === 'en' ? 'de' : 'en'); }
});
new MutationObserver(() => { for (const b of document.querySelectorAll('[data-lang-toggle]')) if (b.textContent !== (lang === 'en' ? 'Deutsch' : 'English')) label(b); })
  .observe(document.documentElement, { childList: true, subtree: true });

addButton();
obs.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
setLang(lang);
