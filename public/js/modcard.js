// Carte de mod façon jeu : illustration officielle, cadre de la rareté, coût et polarité, rangs.
import { esc, imgUrl, polIcon } from './ui.js';
import { S } from './state.js';

const RARITY = { Common: 'common', Uncommon: 'uncommon', Rare: 'rare', Legendary: 'legendary', Peculiar: 'peculiar', Riven: 'riven' };
export const RARITY_FR = { common: 'Commun', uncommon: 'Peu commun', rare: 'Rare', legendary: 'Légendaire', peculiar: 'Particulier', riven: 'Riven', umbra: 'Umbra' };

function rarityClass(m) {
  if (/Randomized/.test(m.id || '') || m.riven) return 'riven';
  if (m.pol === 'umbra' || /Umbra/.test(m.set || '')) return 'umbra';
  return RARITY[m.rar || m.rarity] || 'common';
}

// Effets affichés pour un rang donné (textes du jeu rang par rang ; rang maximal par défaut).
export function modDesc(m, rank) {
  if (!m) return [];
  const max = m.max || 0;
  const r = rank == null ? max : Math.max(0, Math.min(max, rank));
  if (m.dr?.length) return m.dr[Math.min(r, m.dr.length - 1)] || [];
  return m.desc || m.stats || [];
}

// Informations de carte pour un identifiant d'objet : mods du simulateur, autres mods (Archwing,
// Necramech, Railjack…), sinon index général des objets.
export function modInfo(uid) {
  const m = S.idx.mods?.[uid];
  if (m) return m;
  const c = S.bundle?.modCards?.[uid];
  if (c) return { id: uid, name: c.n, en: c.e, img: c.img, rar: c.rar, max: c.max ?? 0, pol: c.pol, drain: c.drain, desc: c.d || [], dr: c.dr };
  const it = S.bundle?.items?.[uid];
  if (!it) return null;
  return { id: uid, name: it.n, en: it.e, img: it.i, rar: it.rar, max: it.max ?? 0, pol: null, drain: null, desc: [] };
}

/**
 * @param {object} m      mod (format du bundle) ou résultat de modInfo
 * @param {object} o      { rank, cost, costCls, size: 'xs'|'sm'|'md', qty, desc: true }
 */
export function modCard(m, o = {}) {
  if (!m) return '';
  const size = o.size || 'md';
  const max = m.max || 0;
  const rank = o.rank == null ? max : Math.max(0, Math.min(max, o.rank));
  const r = rarityClass(m);
  let cost = o.cost;
  if (cost == null && m.drain != null) {
    const d = Math.abs(m.drain) + rank;
    cost = m.drain < 0 ? '+' + d : d;
  }
  const pips = max > 0 ? `<div class="mc-rank">${Array.from({ length: max }, (_, i) => `<i class="${i < rank ? 'on' : ''}"></i>`).join('')}</div>` : '';
  const desc = o.desc === false || size === 'xs' ? '' : `<div class="mc-desc">${esc(modDesc(m, rank).join(' · '))}</div>`;
  const tip = size === 'xs' ? ` data-mc="${esc(m.id)}" data-mc-rank="${rank}"` : '';
  return `<div class="mcard r-${r} sz-${size}"${tip} title="${size === 'xs' ? '' : esc(m.name)}">
    <div class="mc-in">
      <div class="mc-art">${m.img ? `<img loading="lazy" src="${imgUrl(m.img)}" alt="" onerror="this.remove()">` : ''}</div>
      ${cost != null || m.pol ? `<div class="mc-drain ${o.costCls || ''}">${cost != null ? esc(cost) : ''}${m.pol ? polIcon(m.pol, size === 'xs' ? 8 : 12) : ''}</div>` : ''}
      ${size === 'xs' ? '' : `<div class="mc-txt"><div class="mc-name">${esc(m.name)}</div>${desc}</div>`}
      ${pips}
      ${o.qty > 1 ? `<span class="mc-qty">×${o.qty}</span>` : ''}
    </div>
  </div>`;
}

// Aperçu agrandi au survol des petites cartes (une seule fois pour toute l'application).
let tipEl = null;
export function installModCardHover() {
  if (tipEl) return;
  tipEl = document.createElement('div');
  tipEl.className = 'mc-float';
  tipEl.hidden = true;
  document.body.appendChild(tipEl);
  document.addEventListener('mouseover', (e) => {
    const el = e.target.closest?.('[data-mc]');
    if (!el) {
      tipEl.hidden = true;
      return;
    }
    const m = modInfo(el.dataset.mc);
    if (!m) return;
    tipEl.innerHTML = modCard(m, { rank: +el.dataset.mcRank, size: 'md' });
    tipEl.hidden = false;
    const r = el.getBoundingClientRect();
    const w = 170;
    const h = 245;
    let x = r.right + 10;
    if (x + w > window.innerWidth - 8) x = r.left - w - 10;
    let y = Math.min(Math.max(8, r.top - 60), window.innerHeight - h - 8);
    tipEl.style.left = Math.max(8, x) + 'px';
    tipEl.style.top = y + 'px';
  });
  window.addEventListener('scroll', () => (tipEl.hidden = true), true);
}
