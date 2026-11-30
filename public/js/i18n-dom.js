// Traduction de la page à l'affichage (langue anglaise) : chaque texte et chaque attribut lisible
// (title, placeholder, aria-label, alt) ajouté à la page passe par le dictionnaire, avant que le
// navigateur ne l'affiche. Les vues continuent de produire leur HTML en français.
// Un élément marqué translate="no" (noms de joueur, textes saisis…) n'est jamais traduit.
import { tr, lang } from './i18n.js';

const ATTRS = ['title', 'placeholder', 'aria-label', 'alt'];
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE', 'PRE']);
let observer = null;

const blocked = (el) => !el || SKIP.has(el.tagName) || !!el.closest('[translate="no"]');

function textNode(n) {
  if (blocked(n.parentElement)) return;
  const v = n.nodeValue;
  const t = tr(v);
  if (t !== v) n.nodeValue = t;
}

function attrs(el) {
  for (const a of ATTRS) {
    const v = el.getAttribute(a);
    if (!v) continue;
    const t = tr(v);
    if (t !== v) el.setAttribute(a, t);
  }
}

function walk(root) {
  if (root.nodeType === 3) return textNode(root);
  if (root.nodeType !== 1 || blocked(root)) return;
  attrs(root);
  const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.nodeType === 1 && (SKIP.has(n.tagName) || n.getAttribute('translate') === 'no') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  let n = w.nextNode();
  while (n) {
    if (n.nodeType === 3) {
      const v = n.nodeValue;
      const t = tr(v);
      if (t !== v) n.nodeValue = t;
    } else attrs(n);
    n = w.nextNode();
  }
}

export function startDomTranslation() {
  if (observer || lang() === 'fr') return;
  document.documentElement.lang = 'en';
  walk(document.body);
  observer = new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'childList') m.addedNodes.forEach(walk);
      else if (m.type === 'characterData') textNode(m.target);
      else if (m.type === 'attributes' && !blocked(m.target)) attrs(m.target);
    }
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}
