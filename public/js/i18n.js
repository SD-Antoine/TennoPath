// Langue de l'interface (français ou anglais), partagée par la page, le serveur local, les
// overlays et l'application de bureau.
// Les textes sont écrits en français dans le code. En anglais, ils sont traduits au moment de
// l'affichage avec le dictionnaire i18n-en.js, dont les clés sont les textes français :
//   « # » remplace un nombre, « @ » un nom ou un texte libre (traduit à son tour s'il est connu).
// Côté anglais, les « # » et « @ » sont repris dans le même ordre, ou désignés par {0}, {1}…
// Un texte composé (« A · B », « A : B ») est traduit morceau par morceau.
import EN from './i18n-en.js';

export const LANGS = { fr: 'Français', en: 'English' };
let cur = 'fr';
const listeners = new Set();
const cache = new Map();

export const lang = () => cur;
export const locale = () => (cur === 'en' ? 'en-US' : 'fr-FR');
export const normLang = (l) => (String(l || '').toLowerCase().startsWith('en') ? 'en' : 'fr');
export function setLang(l) {
  const n = normLang(l);
  if (n === cur) return;
  cur = n;
  cache.clear();
  for (const f of listeners) f(cur);
}
export const onLang = (f) => listeners.add(f);

// Dictionnaire : textes exacts, puis gabarits (avec # ou @), les plus précis d'abord.
const NUM = '[-+]?\\d+(?:[\\u202f\\u00a0 ,]\\d{3})*(?:[.,]\\d+)?';
const exact = new Map();
const patterns = [];
for (const [k0, v] of Object.entries(EN)) {
  const k = k0.replace(/\s+/g, ' ').trim();
  if (!/[#@]/.test(k)) {
    exact.set(k, v);
    continue;
  }
  const kinds = [];
  const src = k
    .split(/([#@])/)
    .map((p) => {
      if (p === '#') return kinds.push('#'), `(${NUM})`;
      if (p === '@') return kinds.push('@'), '(.+?)';
      return p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('');
  patterns.push({ re: new RegExp('^' + src + '$'), v, kinds, weight: k.replace(/[#@]/g, '').length });
}
patterns.sort((a, b) => b.weight - a.weight);

function fill(v, caps) {
  if (/\{\d\}/.test(v)) return v.replace(/\{(\d)\}/g, (m, d) => caps[+d] ?? '');
  let i = 0;
  return v.replace(/[#@]/g, () => caps[i++] ?? '');
}

function tx(s, depth = 0) {
  const e = exact.get(s);
  if (e != null) return e;
  if (depth > 4) return s;
  // Ponctuation autour du texte : « Profil : », « · votre rang 3 », « Où farmer : »
  const lead = /^([·:–—,;)\s]+)(\S[\s\S]*)$/.exec(s);
  if (lead) {
    const r = tx(lead[2], depth + 1);
    if (r !== lead[2]) return lead[1] + r;
  }
  const trail = /^([\s\S]*?\S)(\s*[·:–—,;(]+)$/.exec(s);
  if (trail) {
    const r = tx(trail[1], depth + 1);
    if (r !== trail[1]) return r + (trail[2].trim() === ':' ? ':' : trail[2]);
  }
  // Textes composés « A · B », « A — B » : chaque morceau
  for (const sep of [' · ', ' — ']) {
    if (!s.includes(sep)) continue;
    const parts = s.split(sep);
    const out = parts.map((x) => tx(x, depth + 1));
    if (out.some((x, i) => x !== parts[i])) return out.join(sep);
  }
  // Gabarits avec nombres (#) ou noms (@)
  for (const p of patterns) {
    const m = p.re.exec(s);
    if (!m) continue;
    const caps = m.slice(1).map((c, i) => (p.kinds[i] === '@' ? tx(c, depth + 1) : c));
    return fill(p.v, caps);
  }
  // « A : B »
  const c = s.indexOf(' : ');
  if (c > 0) {
    const a = s.slice(0, c);
    const ta = tx(a, depth + 1);
    if (ta !== a) return ta + ': ' + tx(s.slice(c + 3), depth + 1);
  }
  return s;
}

// Traduit un texte affiché (rien à faire en français). Les espaces autour sont conservés.
export function tr(text) {
  if (cur === 'fr' || text == null) return text;
  const str = String(text);
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(str);
  const core = m[2];
  if (!core || !/[A-Za-zÀ-ÿ]/.test(core)) return str;
  let r = cache.get(core);
  if (r === undefined) {
    r = tx(core.replace(/\s+/g, ' '));
    if (r === core.replace(/\s+/g, ' ')) r = core;
    if (cache.size > 20000) cache.clear();
    cache.set(core, r);
  }
  return m[1] + r + m[3];
}

// Choix selon la langue, pour les rares textes construits autrement (ex. pluriels anglais).
export const pick = (fr, en) => (cur === 'en' ? en : fr);
