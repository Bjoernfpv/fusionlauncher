// Sprache der Oberfläche. Im Code stehen die deutschen Texte, lang-en.js liefert
// die englischen dazu. tests/check_i18n.mjs prüft, dass keiner fehlt.
import { EN } from './lang-en.js';

export let lang = 'de';
export const locale = () => (lang === 'en' ? 'en-GB' : 'de-CH');

/** setting: 'auto' | 'de' | 'en' */
export function setLang(setting) {
  lang = setting === 'de' || setting === 'en' ? setting : /^de\b/i.test(navigator.language || '') ? 'de' : 'en';
  document.documentElement.lang = lang;
}

/** Beispiel: t(Text mit {name}, { name }) */
export function t(text, vars) {
  let s = lang === 'en' ? EN[text] ?? text : text;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
  return s;
}

/** n(3, '{n} Design', '{n} Designs') */
export const n = (count, one, many, vars) => t(count === 1 ? one : many, { n: count, ...vars });

/** Feste Texte aus index.html übersetzen. */
export function translateDom(root) {
  if (lang === 'de') return;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const s = walk.currentNode.nodeValue.trim();
    if (s && EN[s]) walk.currentNode.nodeValue = walk.currentNode.nodeValue.replace(s, EN[s]);
  }
  for (const el of root.querySelectorAll('[title], [placeholder], [aria-label]')) {
    for (const a of ['title', 'placeholder', 'aria-label']) {
      const v = el.getAttribute(a);
      if (v && EN[v]) el.setAttribute(a, EN[v]);
    }
  }
}
