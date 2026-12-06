import { POLARITY_INFO } from './engine/constants.js';
import { locale, lang } from './i18n.js';
import { POLARITY_PATHS } from './engine/polarity-icons.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Nombres au format de la langue choisie (1 234,5 en français, 1,234.5 en anglais).
let nfs = null;
const nf = (d) => {
  if (!nfs || nfs.loc !== locale()) nfs = { loc: locale(), f: [0, 1, 2].map((x) => new Intl.NumberFormat(locale(), { maximumFractionDigits: x })) };
  return nfs.f[d];
};
export const fmt = (n, d = 0) => (n == null || !Number.isFinite(n) ? '—' : nf(d === 0 ? 0 : d === 1 ? 1 : 2).format(n));
export const pct = (x, d = 0) => (x == null || !Number.isFinite(x) ? '—' : fmt(x * 100, d) + (lang() === 'en' ? '%' : ' %'));
export function compact(n) {
  if (n == null || !Number.isFinite(n)) return '—';
  const a = Math.abs(n);
  if (a >= 1e9) return fmt(n / 1e9, 2) + ' G';
  if (a >= 1e6) return fmt(n / 1e6, 2) + ' M';
  if (a >= 1e4) return fmt(n / 1e3, 1) + ' k';
  return fmt(n, a < 10 ? 1 : 0);
}
export function duration(min) {
  if (min == null || !Number.isFinite(min)) return '—';
  if (min < 1) return fmt(min * 60) + ' s';
  if (min < 90) return fmt(min, min < 10 ? 1 : 0) + ' min';
  const h = min / 60;
  if (h < 48) return fmt(h, 1) + ' h';
  return fmt(h / 24, 1) + (lang() === 'en' ? ' d' : ' j');
}
// Compte à rebours jusqu'à une date (millisecondes) : « 2 j 4 h », « 5 h 07 », « 12 min ».
export function countdown(until, now = Date.now()) {
  if (until == null || !Number.isFinite(until)) return '—';
  const m = Math.max(0, Math.round((until - now) / 60000));
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  if (d) return `${d} ${lang() === 'en' ? 'd' : 'j'} ${h} h`;
  if (h) return `${h} h ${String(m % 60).padStart(2, '0')}`;
  return `${m} min`;
}
export function seconds(s) {
  if (!Number.isFinite(s)) return '∞';
  if (s < 1) return fmt(s * 1000) + ' ms';
  if (s < 120) return fmt(s, 2) + ' s';
  return duration(s / 60);
}
export const ago = (t) => {
  const en = lang() === 'en';
  if (!t) return en ? 'never' : 'jamais';
  const m = (Date.now() - t) / 60000;
  if (m < 1) return en ? 'just now' : "à l'instant";
  if (m < 60) return en ? `${fmt(m)} min ago` : `il y a ${fmt(m)} min`;
  if (m < 48 * 60) return en ? `${fmt(m / 60)} h ago` : `il y a ${fmt(m / 60)} h`;
  return en ? `${fmt(m / 1440)} d ago` : `il y a ${fmt(m / 1440)} j`;
};

export const imgUrl = (name) => (name ? `https://cdn.warframestat.us/img/${encodeURIComponent(name)}` : '');
export const thumb = (name, cls = '') => (name ? `<img class="thumb ${cls}" loading="lazy" src="${imgUrl(name)}" alt="" onerror="this.style.visibility='hidden'">` : `<span class="thumb ${cls}"></span>`);
export const marketUrl = (slug) => `https://warframe.market/items/${encodeURIComponent(slug)}`;

// Symbole officiel d'une polarité en SVG (couleur = currentColor).
export function polIcon(pol, size = 14) {
  const ic = POLARITY_PATHS[pol];
  if (!ic) return '';
  const paths = ic.paths.map((p) => `<path d="${p.d}" fill="${p.fill ? 'currentColor' : 'none'}"${p.stroke ? ` stroke="currentColor" stroke-width="${p.sw}"` : ''}${p.evenodd ? ' fill-rule="evenodd"' : ''}/>`).join('');
  return `<svg class="pol-ico" viewBox="${ic.vb}" width="${size}" height="${size}" aria-hidden="true">${paths}</svg>`;
}

export function polBadge(pol) {
  if (!pol) return '<span class="pol" title="Aucune polarité">·</span>';
  const p = POLARITY_INFO[pol] || { sym: '?', name: pol };
  const ico = polIcon(pol);
  return `<span class="pol set" title="${esc(p.name)}">${ico || esc(p.sym)}</span>`;
}

export function debounce(fn, ms = 200) {
  let t;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}

export function toast(msg, kind = '') {
  const root = document.getElementById('toast-root');
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.textContent = msg;
  root.appendChild(el);
  setTimeout(() => el.remove(), kind === 'bad' ? 7000 : 4000);
}

export function openModal(html, { onMount, wide = false } = {}) {
  const root = document.getElementById('modal-root');
  root.innerHTML = `<div class="modal-backdrop"><div class="modal" style="${wide ? 'width:min(1000px,100%)' : ''}">${html}</div></div>`;
  const back = root.firstElementChild;
  const close = () => {
    root.innerHTML = '';
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };
  document.addEventListener('keydown', onKey);
  back.addEventListener('mousedown', (e) => {
    if (e.target === back) close();
  });
  back.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
  onMount?.(back.firstElementChild, close);
  return close;
}

// Champ de recherche avec liste de suggestions.
export function attachSearch(input, { source, render, onPick, max = 30 }) {
  const box = document.createElement('div');
  box.className = 'search-results';
  box.hidden = true;
  input.parentElement.classList.add('search-box');
  input.parentElement.appendChild(box);
  let items = [];
  let hl = 0;
  const show = () => {
    items = source(input.value.trim()).slice(0, max);
    hl = 0;
    if (!items.length) {
      box.hidden = true;
      return;
    }
    box.innerHTML = items.map((it, i) => `<div data-i="${i}" class="${i === 0 ? 'hl' : ''}">${render(it)}</div>`).join('');
    box.hidden = false;
  };
  const pick = (i) => {
    const it = items[i];
    if (!it) return;
    box.hidden = true;
    onPick(it);
  };
  input.addEventListener('input', debounce(show, 80));
  input.addEventListener('focus', show);
  input.addEventListener('keydown', (e) => {
    if (box.hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      hl = (hl + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      [...box.children].forEach((c, i) => c.classList.toggle('hl', i === hl));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pick(hl);
    } else if (e.key === 'Escape') box.hidden = true;
  });
  box.addEventListener('mousedown', (e) => {
    const d = e.target.closest('[data-i]');
    if (d) {
      e.preventDefault();
      pick(+d.dataset.i);
    }
  });
  input.addEventListener('blur', () => setTimeout(() => (box.hidden = true), 150));
}

export function norm(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}
