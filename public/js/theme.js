// Thèmes de l'application et des overlays : thème sombre (par défaut), thème clair, ou couleurs
// personnalisées (couleur unie ou dégradé pour les fonds et les couleurs d'accent), image
// d'arrière-plan. Module partagé : le serveur l'importe aussi pour colorer les overlays
// (aucun accès au DOM hors des fonctions appelées par la page).

// Une valeur de couleur : « #rrggbb », ou { from, to, angle } pour un dégradé (angle CSS en degrés).
// g: true = le dégradé est possible (fonds et couleurs de remplissage ; pas les textes ni les bordures).
export const THEME_TOKENS = [
  { k: 'bg', l: 'Fond de la page', grp: 'Fonds', g: true },
  { k: 'side', l: 'Menu latéral', grp: 'Fonds', g: true },
  { k: 'card', l: 'Cadres', grp: 'Fonds', g: true },
  { k: 'soft', l: 'Champs, survols et zones secondaires', grp: 'Fonds' },
  { k: 'chip', l: 'Étiquettes', grp: 'Fonds' },
  { k: 'line', l: 'Bordures', grp: 'Fonds' },
  { k: 'text', l: 'Texte', grp: 'Textes' },
  { k: 'muted', l: 'Texte secondaire', grp: 'Textes' },
  { k: 'link', l: 'Liens et informations', grp: 'Textes' },
  { k: 'accent', l: 'Couleur principale (boutons, barres, titres actifs)', grp: 'Couleurs', g: true },
  { k: 'onAccent', l: 'Texte sur la couleur principale', grp: 'Couleurs' },
  { k: 'accentSoft', l: 'Fond de la page active du menu', grp: 'Couleurs', g: true },
  { k: 'second', l: 'Couleur secondaire (bouton « Liaison au jeu »)', grp: 'Couleurs', g: true },
  { k: 'onSecond', l: 'Texte sur la couleur secondaire', grp: 'Couleurs' },
  { k: 'good', l: 'Réussite', grp: 'Couleurs' },
  { k: 'bad', l: 'Erreurs et alertes', grp: 'Couleurs' },
  { k: 'shield', l: 'Boucliers', grp: 'Couleurs' },
  { k: 'health', l: 'Santé', grp: 'Couleurs' },
];

export const OVERLAY_TOKENS = [
  { k: 'bg', l: 'Fond', g: true },
  { k: 'title', l: 'Titres et liseré' },
  { k: 'text', l: 'Texte' },
  { k: 'muted', l: 'Texte secondaire' },
  { k: 'track', l: 'Fond des barres' },
  { k: 'fill', l: 'Barres de progression', g: true },
  { k: 'good', l: 'Objectif atteint' },
  { k: 'line', l: 'Bordure et séparateurs' },
];

// Mêmes valeurs que les couleurs par défaut de style.css (:root) pour le thème sombre.
export const PRESETS = {
  dark: {
    bg: '#0e1118', side: '#161a24', card: '#161a24', soft: '#1d2230', chip: '#232938', line: '#2a3142',
    text: '#e6e8ee', muted: '#98a0b3', link: '#6aa8ff',
    accent: '#d9b45a', onAccent: '#1a1405', accentSoft: '#3a311b', second: '#3fb8af', onSecond: '#04201d',
    good: '#46c487', bad: '#ff6b5c', shield: '#5cbcff', health: '#ff5a52',
  },
  light: {
    bg: '#f4f5f8', side: '#ffffff', card: '#ffffff', soft: '#eceef3', chip: '#e6e9f0', line: '#d9dce5',
    text: '#1b1f2a', muted: '#5d6577', link: '#2a6fb5',
    accent: '#a07a1f', onAccent: '#1a1405', accentSoft: '#f3e8cc', second: '#17837c', onSecond: '#ffffff',
    good: '#1f8a52', bad: '#c0392b', shield: '#1f7fc4', health: '#d33a32',
  },
};

export const BG_FITS = { cover: "Remplir l'écran", contain: 'Image entière', tile: 'Mosaïque' };

export const DEFAULT_THEME = {
  mode: 'dark', // dark | light | custom
  custom: null, // couleurs du thème personnalisé (toutes les clés de THEME_TOKENS)
  panels: 100, // opacité des cadres et du menu latéral (%)
  background: { fit: 'cover', dim: 55 }, // image d'arrière-plan : ajustement, assombrissement (%)
  overlay: { follow: true, colors: null }, // overlays : couleurs de l'appli, ou les leurs
};

const HEX = /^#[0-9a-f]{6}$/i;
export const isHex = (v) => typeof v === 'string' && HEX.test(v);
export const isGradient = (v) => !!v && typeof v === 'object' && isHex(v.from) && isHex(v.to) && Number.isFinite(+v.angle);
export const solid = (v) => (isGradient(v) ? v.from : v);
export const fillCss = (v) => (isGradient(v) ? `linear-gradient(${Math.round(+v.angle)}deg, ${v.from}, ${v.to})` : v);

// Valeur propre pour un jeton (null si invalide) : un dégradé seulement là où il est permis.
export function cleanColor(v, allowGradient) {
  if (isHex(v)) return v.toLowerCase();
  if (allowGradient && isGradient(v)) return { from: v.from.toLowerCase(), to: v.to.toLowerCase(), angle: ((Math.round(+v.angle) % 360) + 360) % 360 };
  return null;
}

// Luminance relative (WCAG) d'une couleur « #rrggbb ».
export function luminance(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

export function palette(t) {
  if (t?.mode === 'light') return { ...PRESETS.light };
  if (t?.mode === 'custom' && t.custom) return { ...PRESETS.dark, ...t.custom };
  return { ...PRESETS.dark };
}

// Contrôles natifs et ombres : clairs ou sombres selon le fond de la page.
export const schemeOf = (pal) => (luminance(solid(pal.bg)) > 0.35 ? 'light' : 'dark');

export function overlayColors(t) {
  const p = palette(t);
  const base = { bg: p.bg, title: solid(p.accent), text: p.text, muted: p.muted, track: p.soft, fill: p.accent, good: p.good, line: p.line };
  if (t?.overlay?.follow === false && t.overlay.colors) return { ...base, ...t.overlay.colors };
  return base;
}

// Variables CSS de l'application pour un thème (et une image d'arrière-plan éventuelle).
export function themeVars(t, bgUrl = null) {
  const p = palette(t);
  const scheme = schemeOf(p);
  const op = Math.max(40, Math.min(100, +t?.panels || 100));
  const alpha = (hex) => (op >= 100 ? hex : `color-mix(in srgb, ${hex} ${op}%, transparent)`);
  const panelFill = (v) => (isGradient(v) ? `linear-gradient(${Math.round(+v.angle)}deg, ${alpha(v.from)}, ${alpha(v.to)})` : alpha(v));
  const vars = {
    '--bg': solid(p.bg), '--bg-fill': fillCss(p.bg),
    '--side': solid(p.side), '--side-fill': panelFill(p.side),
    '--bg-2': solid(p.card), '--card-fill': panelFill(p.card),
    '--bg-3': p.soft, '--chip': p.chip, '--line': p.line,
    '--text': p.text, '--muted': p.muted, '--info': p.link,
    '--accent': solid(p.accent), '--accent-fill': fillCss(p.accent), '--on-accent': p.onAccent,
    '--accent-soft': solid(p.accentSoft), '--accent-soft-fill': fillCss(p.accentSoft),
    '--second': solid(p.second), '--second-fill': fillCss(p.second), '--on-second': p.onSecond,
    '--good': p.good, '--bad': p.bad, '--shield': p.shield, '--health': p.health,
    '--shadow': scheme === 'dark' ? '0 1px 2px rgba(0,0,0,.4), 0 6px 20px rgba(0,0,0,.25)' : '0 1px 2px rgba(0,0,0,.06), 0 4px 14px rgba(0,0,0,.05)',
  };
  if (bgUrl) {
    const b = { ...DEFAULT_THEME.background, ...(t?.background || {}) };
    vars['--bg-url'] = `url("${bgUrl}")`;
    vars['--bg-size'] = b.fit === 'contain' ? 'contain' : b.fit === 'tile' ? 'auto' : 'cover';
    vars['--bg-repeat'] = b.fit === 'tile' ? 'repeat' : 'no-repeat';
    vars['--bg-dim'] = `color-mix(in srgb, ${solid(p.bg)} ${Math.max(0, Math.min(90, +b.dim || 0))}%, transparent)`;
  }
  return { vars, scheme };
}

// --- Côté page uniquement ------------------------------------------------------------------
const CACHE_KEY = 'wf-theme';
let applied = [];

export function bgUrlOf(images) {
  const v = images?.background?.v;
  return v ? `/api/custom-image?slot=background&v=${v}` : null;
}

export function applyTheme(t, images) {
  const root = document.documentElement;
  const bgUrl = bgUrlOf(images);
  const { vars, scheme } = themeVars(t, bgUrl);
  for (const k of applied) if (!(k in vars)) root.style.removeProperty(k);
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  applied = Object.keys(vars);
  root.dataset.theme = scheme;
  root.style.colorScheme = scheme;
  root.classList.toggle('has-bg', !!bgUrl);
  // Copie locale pour appliquer le thème dès l'ouverture de la page (voir theme-boot.js).
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ scheme, vars, bg: !!bgUrl }));
  } catch {}
}
