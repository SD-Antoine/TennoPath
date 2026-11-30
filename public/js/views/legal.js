// Pages juridiques (public/legal/*.html) : politique de confidentialité, conditions d'utilisation,
// mentions légales, licences et crédits. Les champs {{…}} sont remplis depuis about.js ; ceux qui
// restent vides sont signalés « à compléter », sauf dans un bloc conditionnel (voir blocks()).
import { S } from '../state.js';
import { esc } from '../ui.js';
import { ABOUT, LEGAL_PAGES } from '../about.js';
import { tr, pick, lang, locale } from '../i18n.js';

// Pages en français (public/legal/) ou en anglais (public/legal/en/), selon la langue choisie.
const cache = {};
const todo = (what) => `<mark class="todo">${esc(pick(`[à compléter : ${what}]`, `[to be completed: ${tr(what)}]`))}</mark>`;
const link = (url, label = url) => `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(label)}</a>`;

function contactHtml() {
  const c = field(ABOUT.contact);
  if (!c) return todo('adresse de contact');
  if (/^[^@\s]+@[^@\s]+$/.test(c)) return `<a href="mailto:${esc(c)}">${esc(c)}</a>`;
  if (/^https?:\/\//i.test(c)) return link(c);
  return esc(c);
}

// Valeur d'about.js : texte, ou objet { fr, en } selon la langue.
const field = (v) => String((v && typeof v === 'object' ? v[lang()] ?? v.fr : v) ?? '').trim();

// Blocs conditionnels : {{#CHAMP}}…{{/CHAMP}} n'est gardé que si le champ est rempli,
// {{^CHAMP}}…{{/CHAMP}} seulement s'il est vide (ex. phrases qui citent l'adresse de contact).
const FIELDS = { CONTACT: 'contact', DEPOT: 'repo', HEBERGEUR: 'host', EDITEUR: 'publisher' };
function blocks(html) {
  return html.replace(/\{\{([#^])(\w+)\}\}([\s\S]*?)\{\{\/\2\}\}/g, (m, kind, k, inner) => {
    const filled = !!field(ABOUT[FIELDS[k] || k]);
    return (kind === '#') === filled ? inner : '';
  });
}

function fill(html) {
  const host = field(ABOUT.host);
  const values = {
    APP: esc(ABOUT.appName),
    EDITEUR: field(ABOUT.publisher) ? esc(field(ABOUT.publisher)) : todo("nom ou pseudonyme de l'éditeur"),
    CONTACT: contactHtml(),
    DEPOT: field(ABOUT.repo) ? link(field(ABOUT.repo)) : todo('adresse du dépôt du code source'),
    HEBERGEUR: host ? esc(host) : todo('hébergeur des téléchargements'),
    DATE: esc(new Date(ABOUT.legalUpdated + 'T12:00:00').toLocaleDateString(locale(), { dateStyle: 'long' })),
    VERSION: esc(S.desktop?.version || '?'),
    DOSSIER: S.desktop?.dataDir
      ? `<code>${esc(S.desktop.dataDir)}</code>`
      : pick(
          "dossiers <code>data</code> et <code>user</code> du dossier de l'application ; pour l'application installée, <code>%APPDATA%\\TennoPath</code>",
          "<code>data</code> and <code>user</code> folders in the app folder; for the installed app, <code>%APPDATA%\\TennoPath</code>",
        ),
  };
  return blocks(html).replace(/\{\{(\w+)\}\}/g, (m, k) => values[k] ?? m);
}

export async function legalHtml(page) {
  const key = lang() + ':' + page;
  if (!cache[key]) {
    const r = await fetch(`/legal/${lang() === 'en' ? 'en/' : ''}${page}.html`);
    if (!r.ok) throw new Error(pick('page introuvable', 'page not found'));
    cache[key] = await r.text();
  }
  return fill(cache[key]);
}

export function render(el, args = []) {
  const page = LEGAL_PAGES.some(([k]) => k === args[0]) ? args[0] : LEGAL_PAGES[0][0];
  el.innerHTML = `
    <div class="page-head">
      <a class="btn small ghost" href="#/parametres/apropos">← Paramètres</a>
      <nav class="sec-nav">${LEGAL_PAGES.map(([k, l]) => `<a class="chip${k === page ? ' on' : ''}" href="#/legal/${k}">${esc(l)}</a>`).join('')}</nav>
    </div>
    <article class="card legal" id="legal-body" ${lang() === 'en' ? 'translate="no"' : ''}><p class="muted">${pick('Chargement…', 'Loading…')}</p></article>`;
  legalHtml(page)
    .then((html) => {
      const box = el.querySelector('#legal-body');
      if (box) box.innerHTML = html;
    })
    .catch((e) => {
      const box = el.querySelector('#legal-body');
      if (box) box.innerHTML = `<div class="notice bad">Page indisponible : ${esc(e.message)}</div>`;
    });
}
