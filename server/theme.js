// Thème de l'application et des overlays (user/theme.json) : lecture et validation.
import path from 'node:path';
import { USER_DIR, readJSON, writeJSON } from './util.js';
import { THEME_TOKENS, OVERLAY_TOKENS, DEFAULT_THEME, BG_FITS, cleanColor } from '../public/js/theme.js';

const FILE = path.join(USER_DIR, 'theme.json');
const clamp = (v, lo, hi, def) => (Number.isFinite(+v) && v !== null && v !== '' ? Math.max(lo, Math.min(hi, Math.round(+v))) : def);

function cleanColors(src, tokens) {
  if (!src || typeof src !== 'object') return null;
  const out = {};
  for (const t of tokens) {
    const v = cleanColor(src[t.k], !!t.g);
    if (v) out[t.k] = v;
  }
  return Object.keys(out).length ? out : null;
}

export function normalizeTheme(t = {}) {
  const d = DEFAULT_THEME;
  const bg = t.background || {};
  const ov = t.overlay || {};
  return {
    mode: ['dark', 'light', 'custom'].includes(t.mode) ? t.mode : d.mode,
    custom: cleanColors(t.custom, THEME_TOKENS),
    panels: clamp(t.panels, 40, 100, d.panels),
    background: { fit: Object.hasOwn(BG_FITS, bg.fit) ? bg.fit : d.background.fit, dim: clamp(bg.dim, 0, 90, d.background.dim) },
    overlay: { follow: ov.follow !== false, colors: cleanColors(ov.colors, OVERLAY_TOKENS) },
  };
}

export const getTheme = () => normalizeTheme(readJSON(FILE, {}) || {});

export function saveTheme(t) {
  const next = normalizeTheme(t);
  writeJSON(FILE, next);
  return next;
}
