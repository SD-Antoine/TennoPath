// Paramètres › Apparence : thème sombre (par défaut), clair ou personnalisé (chaque couleur unie
// ou en dégradé), opacité des cadres, image d'arrière-plan ; couleurs des overlays.
// Les changements s'appliquent aussitôt à toute l'application et sont enregistrés automatiquement.
import { api } from '../api.js';
import { S } from '../state.js';
import { esc, toast } from '../ui.js';
import { THEME_TOKENS, OVERLAY_TOKENS, PRESETS, DEFAULT_THEME, BG_FITS, palette, overlayColors, applyTheme, fillCss, solid, isGradient, bgUrlOf } from '../theme.js';

const IMG_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const MAX_IMG = 30 * 1024 * 1024;
const clone = (o) => JSON.parse(JSON.stringify(o));
const theme = () => {
  if (!S.theme) S.theme = clone(DEFAULT_THEME);
  return S.theme;
};

// --- Enregistrement ------------------------------------------------------------------------
let saveTimer = null;
function commit(redrawOverlayPreview = true) {
  applyTheme(theme(), S.themeImages);
  if (redrawOverlayPreview) paintOverlayPreview();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      await api.saveTheme(theme());
      flash('Enregistré');
    } catch (e) {
      toast(e.message, 'bad');
    }
  }, 350);
}
function flash(msg) {
  document.querySelectorAll('.ap-saved').forEach((n) => {
    n.textContent = msg;
    n.classList.add('on');
    clearTimeout(n._t);
    n._t = setTimeout(() => n.classList.remove('on'), 1600);
  });
}

// --- Ligne d'une couleur (unie ou dégradé) ----------------------------------------------------
function tokenRow(scope, tk, v) {
  const g = isGradient(v);
  const from = solid(v);
  const to = g ? v.to : from;
  const ang = g ? Math.round(v.angle) : 135;
  return `<div class="tk" data-scope="${scope}" data-k="${tk.k}">
    <span class="tk-sw" style="background:${esc(fillCss(v))}"></span>
    <span class="tk-l">${esc(tk.l)}</span>
    <span class="tk-c">
      ${tk.g ? `<select class="tk-kind" aria-label="Type de couleur : ${esc(tk.l)}"><option value="s">Unie</option><option value="g" ${g ? 'selected' : ''}>Dégradé</option></select>` : ''}
      <input type="color" class="tk-from" value="${esc(from)}" aria-label="${esc(tk.l)}${tk.g ? ' (départ)' : ''}">
      ${tk.g ? `<input type="color" class="tk-to" value="${esc(to)}" aria-label="${esc(tk.l)} (arrivée)" ${g ? '' : 'hidden'}>
      <label class="tk-ang" ${g ? '' : 'hidden'} title="Direction du dégradé"><input type="range" min="0" max="360" step="15" value="${ang}" aria-label="Direction du dégradé : ${esc(tk.l)}"><span>${ang}°</span></label>` : ''}
    </span>
  </div>`;
}

function readRow(row) {
  const from = row.querySelector('.tk-from').value;
  const kind = row.querySelector('.tk-kind')?.value || 's';
  if (kind !== 'g') return from;
  return { from, to: row.querySelector('.tk-to').value, angle: +row.querySelector('.tk-ang input').value };
}

function bindRows(box) {
  const onChange = (e) => {
    const row = e.target.closest('.tk');
    if (!row) return;
    const g = row.querySelector('.tk-kind')?.value === 'g';
    row.querySelector('.tk-to')?.toggleAttribute('hidden', !g);
    row.querySelector('.tk-ang')?.toggleAttribute('hidden', !g);
    // Passage en dégradé : arrivée par défaut un peu différente du départ, pour que l'effet se voie.
    if (e.target.classList.contains('tk-kind') && g) {
      const to = row.querySelector('.tk-to');
      if (to.value === row.querySelector('.tk-from').value) to.value = shade(to.value);
    }
    const v = readRow(row);
    const angOut = row.querySelector('.tk-ang span');
    if (angOut) angOut.textContent = row.querySelector('.tk-ang input').value + '°';
    row.querySelector('.tk-sw').style.background = fillCss(v);
    const t = theme();
    if (row.dataset.scope === 'app') t.custom = { ...(t.custom || {}), [row.dataset.k]: v };
    else t.overlay = { ...t.overlay, colors: { ...(t.overlay.colors || {}), [row.dataset.k]: v } };
    commit();
  };
  box.addEventListener('input', onChange);
  box.addEventListener('change', (e) => {
    if (e.target.classList.contains('tk-kind')) onChange(e);
  });
}

// Variante plus claire ou plus foncée d'une couleur (point d'arrivée proposé pour un dégradé).
function shade(hex) {
  const n = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const light = n[0] * 0.299 + n[1] * 0.587 + n[2] * 0.114 > 128;
  return '#' + n.map((c) => Math.round(light ? c * 0.6 : c + (255 - c) * 0.35).toString(16).padStart(2, '0')).join('');
}

// --- Bloc « Apparence » ------------------------------------------------------------------------
const swatches = (pal) => ['bg', 'card', 'accent', 'second', 'text'].map((k) => `<i style="background:${esc(fillCss(pal[k]))}"></i>`).join('');

export function appearanceHtml() {
  return '<div id="appearance"></div>';
}

export function drawAppearance(root) {
  const box = root.querySelector('#appearance');
  if (!box) return;
  const t = theme();
  const pal = palette(t);
  const imgUrl = bgUrlOf(S.themeImages);
  const bg = { ...DEFAULT_THEME.background, ...(t.background || {}) };
  const mode = (v, label, p) => `<label class="seg-opt theme-opt"><input type="radio" name="th-mode" value="${v}" ${t.mode === v ? 'checked' : ''}><span class="th-sw">${swatches(p)}</span>${label}</label>`;
  const groups = [...new Set(THEME_TOKENS.map((x) => x.grp))];
  box.innerHTML = `
    <div class="grid c2">
      <div class="card stack">
        <div class="row between"><h2 style="margin:0">Thème</h2><span class="ap-saved muted"></span></div>
        <div class="seg">
          ${mode('dark', 'Sombre', PRESETS.dark)}
          ${mode('light', 'Clair', PRESETS.light)}
          ${mode('custom', 'Personnalisé', t.custom ? { ...PRESETS.dark, ...t.custom } : pal)}
        </div>
        <p class="muted"><small>${t.mode === 'custom' ? 'Modifiez chaque couleur ci-dessous : le résultat s\'affiche aussitôt dans toute l\'application.' : 'Choisissez « Personnalisé » pour modifier chaque couleur (unie ou en dégradé), à partir du thème actuel.'}</small></p>
        <label class="f">Opacité des cadres et du menu latéral : <b id="ap-panels-v">${t.panels} %</b>
          <input type="range" id="ap-panels" min="40" max="100" step="5" value="${t.panels}"></label>
        <p class="muted"><small>En dessous de 100 %, l'image d'arrière-plan ou le dégradé du fond se voit à travers les cadres.</small></p>
      </div>
      <div class="card stack">
        <h2 style="margin:0">Image d'arrière-plan</h2>
        <div class="bg-thumb" ${imgUrl ? `style="background-image:url('${esc(imgUrl)}')"` : ''}>${imgUrl ? '' : '<span class="muted">Aucune image</span>'}</div>
        <label class="f">Image ou GIF animé (PNG, JPEG, GIF, WebP – 30 Mo max.)<input type="file" id="ap-bg-file" accept="${IMG_TYPES.join(',')}"></label>
        <div class="row">
          <label class="f" style="flex:1">Ajustement<select id="ap-bg-fit">${Object.entries(BG_FITS).map(([k, l]) => `<option value="${k}" ${bg.fit === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
          <label class="f" style="flex:2">Assombrissement (lisibilité) : <b id="ap-bg-dim-v">${bg.dim} %</b><input type="range" id="ap-bg-dim" min="0" max="90" step="5" value="${bg.dim}"></label>
        </div>
        <div class="row">${imgUrl ? '<button type="button" class="small ghost" id="ap-bg-del">Retirer l\'image</button>' : ''}<small class="muted">L'image reste sur cet ordinateur : elle n'est envoyée nulle part.</small></div>
      </div>
    </div>
    ${t.mode === 'custom' ? `
    <div class="card" style="margin-top:14px" id="ap-custom">
      <div class="row between" style="margin-bottom:8px"><h2 style="margin:0">Couleurs personnalisées</h2>
        <div class="row"><span class="ap-saved muted"></span><button type="button" class="small" data-from="dark">Repartir du thème sombre</button><button type="button" class="small" data-from="light">Repartir du thème clair</button></div></div>
      <div class="tk-groups">${groups.map((gname) => `<div class="tk-group"><h3>${esc(gname)}</h3>${THEME_TOKENS.filter((x) => x.grp === gname).map((tk) => tokenRow('app', tk, pal[tk.k])).join('')}</div>`).join('')}</div>
      <p class="muted" style="margin-top:8px"><small>Dégradé possible pour les fonds et les couleurs de remplissage (boutons, barres, menu). Les textes et les bordures restent unis : un dégradé les rendrait illisibles. Les cartes de mods gardent les couleurs de rareté du jeu.</small></p>
    </div>` : ''}`;

  box.querySelectorAll('input[name="th-mode"]').forEach((r) => r.addEventListener('change', () => {
    const t2 = theme();
    if (r.value === 'custom' && !t2.custom) t2.custom = palette(t2); // à partir du thème affiché
    t2.mode = r.value;
    commit();
    drawAppearance(root);
  }));
  box.querySelector('#ap-panels').addEventListener('input', (e) => {
    theme().panels = +e.target.value;
    box.querySelector('#ap-panels-v').textContent = e.target.value + ' %';
    commit(false);
  });
  box.querySelector('#ap-bg-fit').addEventListener('change', (e) => {
    theme().background = { ...bg, ...theme().background, fit: e.target.value };
    commit(false);
  });
  box.querySelector('#ap-bg-dim').addEventListener('input', (e) => {
    theme().background = { ...bg, ...theme().background, dim: +e.target.value };
    box.querySelector('#ap-bg-dim-v').textContent = e.target.value + ' %';
    commit(false);
  });
  box.querySelector('#ap-bg-file').addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    if (!IMG_TYPES.includes(f.type)) return toast('Format non pris en charge : choisissez une image PNG, JPEG, GIF ou WebP.', 'bad');
    if (f.size > MAX_IMG) return toast('Image trop lourde (30 Mo maximum).', 'bad');
    try {
      S.themeImages = (await api.uploadImage('background', f)).images || {};
      applyTheme(theme(), S.themeImages);
      toast("Image d'arrière-plan enregistrée.");
      drawAppearance(root);
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  box.querySelector('#ap-bg-del')?.addEventListener('click', async () => {
    try {
      S.themeImages = (await api.deleteImage('background')).images || {};
      applyTheme(theme(), S.themeImages);
      drawAppearance(root);
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  box.querySelectorAll('[data-from]').forEach((b) => b.addEventListener('click', () => {
    theme().custom = { ...PRESETS[b.dataset.from] };
    commit();
    drawAppearance(root);
  }));
  const custom = box.querySelector('#ap-custom');
  if (custom) bindRows(custom);
}

// --- Couleurs des overlays -------------------------------------------------------------------
export function overlayColorsHtml() {
  return '<div id="ov-colors"></div>';
}

function paintOverlayPreview() {
  const box = document.querySelector('#ov-preview');
  if (!box) return;
  const c = overlayColors(theme());
  box.style.background = fillCss(c.bg);
  box.style.borderColor = solid(c.line);
  box.innerHTML = `
    <i class="ovp-top" style="background:${esc(c.title)}"></i>
    <div class="ovp-h" style="color:${esc(c.title)}">À faire (1/3 terminés)</div>
    <div class="ovp-row"><span style="color:${esc(c.text)}">Plastides</span><span style="color:${esc(c.muted)}">540 / 1 000</span></div>
    <div class="ovp-bar" style="background:${esc(c.track)}"><span style="width:54%;background:${esc(fillCss(c.fill))}"></span></div>
    <div class="ovp-row"><span style="color:${esc(c.text)}">Endo</span><span style="color:${esc(c.muted)}">10 000 / 10 000</span></div>
    <div class="ovp-bar" style="background:${esc(c.track)}"><span style="width:100%;background:${esc(c.good)}"></span></div>
    <div class="ovp-row"><span><b style="color:${esc(c.good)}">✓</b> <span style="color:${esc(c.muted)}">Le Second Rêve</span></span><span style="color:${esc(c.muted)}">terminée</span></div>
    <hr style="border-color:${esc(c.line)}">
    <div class="ovp-s" style="color:${esc(c.muted)}">Inventaire : mis à jour il y a 5 min</div>`;
}

export function drawOverlayColors(root) {
  const box = root.querySelector('#ov-colors');
  if (!box) return;
  const t = theme();
  const follow = t.overlay?.follow !== false;
  const c = overlayColors(t);
  box.innerHTML = `
    <div class="row between"><h2 style="margin:0">Couleurs des overlays</h2><span class="ap-saved muted"></span></div>
    <div class="seg" style="margin-top:10px">
      <label class="seg-opt"><input type="radio" name="ov-follow" value="1" ${follow ? 'checked' : ''}> Comme l'application</label>
      <label class="seg-opt"><input type="radio" name="ov-follow" value="0" ${follow ? '' : 'checked'}> Personnalisées</label>
    </div>
    <div class="ov-colors-body">
      <div class="ov-preview" id="ov-preview"></div>
      ${follow ? '<p class="muted"><small>Les panneaux reprennent les couleurs du thème de l\'application (fond, couleur principale, textes). Choisissez « Personnalisées » pour leur donner leurs propres couleurs.</small></p>'
        : `<div class="tk-group">${OVERLAY_TOKENS.map((tk) => tokenRow('ov', tk, c[tk.k])).join('')}</div>`}
    </div>
    <p class="muted" style="margin-top:8px"><small>Appliqué aux overlays en quelques secondes, sans les relancer (s'ils ont été lancés avec cette version de l'application).</small></p>`;
  paintOverlayPreview();
  box.querySelectorAll('input[name="ov-follow"]').forEach((r) => r.addEventListener('change', () => {
    const t2 = theme();
    const on = r.value === '1';
    t2.overlay = { ...t2.overlay, follow: on, colors: on ? t2.overlay.colors : t2.overlay.colors || overlayColors({ ...t2, overlay: { follow: true } }) };
    commit();
    drawOverlayColors(root);
  }));
  if (!follow) bindRows(box.querySelector('.tk-group'));
}
