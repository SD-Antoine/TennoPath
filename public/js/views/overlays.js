// Page « Overlays » : petites fenêtres par-dessus le jeu. Lancement, disposition (en pile contre un
// bord de l'écran, un panneau masqué laissant sa place au suivant, ou libre à la souris), taille,
// texte, opacité, couleurs, et pour chaque panneau les informations affichées.
import { api } from '../api.js';
import { S } from '../state.js';
import { esc, toast } from '../ui.js';
import { overlayColorsHtml, drawOverlayColors } from './appearance.js';
import { firstRelicChoice } from './relics.js';

const PANELS = [
  {
    k: 'todo', name: 'À faire', key: 'Ctrl+Alt+T',
    desc: "Objectif suivi (maîtrise, quêtes, schémas et matériaux choisis avec les icônes d'œil de l'onglet À faire) et liste simple.",
    show: { others: 'Autres objectifs (une ligne chacun)', list: 'Objets, quêtes et valeurs de la liste', sync: "Date de la dernière synchronisation de l'inventaire" },
    link: ['#/missions/a-faire', 'Ouvrir la liste à faire'],
  },
  {
    k: 'mission', name: 'Mission en cours', key: 'Ctrl+Alt+M',
    desc: 'Pendant la mission (durée, rotations, objectifs disponibles ici), puis bilan de la dernière mission avec les gains exacts.',
    show: { details: 'Type, ennemis et niveau', timer: 'Durée et prochaine récompense de rotation', rewards: 'Récompenses de la rotation en cours', goals: 'Objectifs de la liste à faire disponibles ici', gains: 'Gains exacts de la dernière mission', note: 'Rappel sur les objets ramassés' },
  },
  {
    k: 'relic', name: 'Reliques', key: 'Ctrl+Alt+R',
    desc: "Affiché autour des écrans de récompenses des fissures du Néant : objets de l'escouade et leur valeur, meilleur choix en tête.",
    show: { squad: 'Votre relique', best: 'Règle du meilleur choix', history: 'Objets obtenus récemment' },
    link: ['#/parametres/reliques', 'Suivi des reliques'],
  },
  {
    k: 'routine', name: 'Routine', key: 'Ctrl+Alt+O',
    desc: 'Activités du jour et de la semaine qui restent à faire ; le panneau se masque une fois tout terminé.',
    show: { day: 'Activités du jour', week: 'Activités de la semaine', done: 'Ligne des activités terminées' },
    link: ['#/missions/routine', 'Composer la routine'],
  },
];

let root = null;
let st = null; // état des overlays (serveur) : { running, connected, cfg, placing, display, error }

const cfg = () => st?.cfg || S.config?.overlay || {};

async function save(patch) {
  try {
    st = await api.overlayConfig(patch);
    S.config.overlay = st.cfg;
    draw();
  } catch (e) {
    toast(e.message, 'bad');
  }
}

function statusChip() {
  if (!st) return '<span class="chip">…</span>';
  const cls = st.connected ? 'good' : st.running ? 'accent' : '';
  const txt = st.connected ? '✓ affichés' : st.running ? 'démarrage…' : st.error ? 'erreur : ' + st.error : 'fermés';
  return `<span class="chip ${cls}">${esc(txt)}</span>`;
}

const range = (k, min, max, step, val, unit) => `<label class="f ov-range">
  <span>${unit.label} <output data-out="${k}">${val}${unit.suffix}</output></span>
  <input type="range" min="${min}" max="${max}" step="${step}" value="${val}" data-num="${k}" data-suffix="${esc(unit.suffix)}">
</label>`;

function launchCard() {
  const c = cfg();
  return `<div class="card stack">
    <div class="row between"><h2 style="margin:0">Lancement</h2>${statusChip()}</div>
    <p class="muted">Petites fenêtres par-dessus le jeu. Elles ne lisent rien dans la mémoire du jeu et n'y injectent rien.</p>
    ${st?.display === 'fullscreen' ? '<div class="notice bad">Warframe est réglé en plein écran exclusif : Windows ne peut rien afficher par-dessus le jeu, et l\'écran des reliques ne peut pas être lu. Choisissez le mode sans bordure (borderless) ou fenêtré dans les options d\'affichage du jeu.</div>' : ''}
    <div class="row">
      <button id="ov-start" class="primary">Lancer les overlays</button>
      <button id="ov-stop">Fermer</button>
      <button id="ov-place" class="${st?.placing ? 'primary' : ''}" title="Affiche tous les panneaux activés pendant 3 minutes, même sans le jeu">${st?.placing ? 'Terminer le placement' : 'Placer les panneaux'}</button>
    </div>
    <label class="chk"><input type="checkbox" data-flag="onlyInGame" ${c.onlyInGame !== false ? 'checked' : ''}> Masqués quand Warframe n'est pas au premier plan</label>
    <label class="chk"><input type="checkbox" data-flag="locked" ${c.locked ? 'checked' : ''}> Verrouillés : les clics traversent les panneaux</label>
    <p class="muted"><small>Raccourcis en jeu : ${PANELS.map((p) => `<code>${p.key}</code> ${esc(p.name.toLowerCase())}`).join(' · ')} · <code>Ctrl+Alt+N</code> objectif suivant · <code>Ctrl+Alt+L</code> verrouiller. Réglez Warframe en plein écran sans bordure ou fenêtré.</small></p>
  </div>`;
}

function layoutCard() {
  const c = cfg();
  const stack = c.layout !== 'free';
  const order = [...PANELS].sort((a, b) => (c[a.k]?.order ?? 0) - (c[b.k]?.order ?? 0));
  return `<div class="card stack">
    <h2 style="margin:0">Disposition</h2>
    <div class="seg">
      <label class="seg-opt"><input type="radio" name="ov-layout" value="stack" ${stack ? 'checked' : ''}> En pile</label>
      <label class="seg-opt"><input type="radio" name="ov-layout" value="free" ${stack ? '' : 'checked'}> Libre</label>
    </div>
    ${stack ? `<p class="muted"><small>Les panneaux s'empilent contre un bord de l'écran du jeu ; un panneau masqué laisse sa place au suivant. Par défaut : bord droit, entre la barre de vie et les munitions.</small></p>
      <div class="seg">
        <label class="seg-opt"><input type="radio" name="ov-anchor" value="right" ${c.anchor !== 'left' ? 'checked' : ''}> Bord droit</label>
        <label class="seg-opt"><input type="radio" name="ov-anchor" value="left" ${c.anchor === 'left' ? 'checked' : ''}> Bord gauche</label>
      </div>
      ${range('top', 0, 90, 1, c.top ?? 30, { label: 'Hauteur du premier panneau', suffix: ' %' })}
      ${range('gap', 0, 40, 1, c.gap ?? 8, { label: 'Espace entre les panneaux', suffix: ' px' })}
      <div><strong>Ordre dans la pile</strong>
        <div class="ov-order">${order.map((p, i) => `<div class="ov-order-row ${c[p.k]?.visible === false ? 'off' : ''}" data-k="${p.k}">
          <span>${i + 1}. ${esc(p.name)}</span>
          <span class="row"><button class="small ghost" data-move="-1" ${i === 0 ? 'disabled' : ''} title="Monter">↑</button><button class="small ghost" data-move="1" ${i === order.length - 1 ? 'disabled' : ''} title="Descendre">↓</button></span>
        </div>`).join('')}</div></div>`
    : `<p class="muted"><small>Déverrouillez les panneaux puis déplacez-les à la souris dans le jeu (ou avec « Placer les panneaux »). Leur position est retenue.</small></p>
      <div class="row"><button class="small ghost" id="ov-reset">Replacer à droite de l'écran</button></div>`}
  </div>`;
}

function sizeCard() {
  const c = cfg();
  return `<div class="card stack">
    <h2 style="margin:0">Taille et texte</h2>
    ${range('width', 240, 600, 10, c.width ?? 330, { label: 'Largeur des panneaux', suffix: ' px' })}
    ${range('font', 70, 160, 5, c.font ?? 100, { label: 'Taille du texte', suffix: ' %' })}
    ${range('opacity', 30, 100, 5, c.opacity ?? 88, { label: 'Opacité', suffix: ' %' })}
    <p class="muted"><small>À l'échelle de Windows (125 %, 150 %…) en plus. Appliqué aux panneaux en quelques secondes.</small></p>
  </div>`;
}

function panelCard(p) {
  const c = cfg()[p.k] || {};
  const show = c.show || {};
  return `<div class="card stack ov-panel" data-panel="${p.k}">
    <div class="row between"><h2 style="margin:0">${esc(p.name)}</h2><code>${p.key}</code></div>
    <label class="chk"><input type="checkbox" data-visible="${p.k}" ${c.visible !== false ? 'checked' : ''}> <strong>Afficher ce panneau</strong></label>
    <p class="muted"><small>${esc(p.desc)}</small></p>
    <div class="ov-show ${c.visible === false ? 'off' : ''}">${Object.entries(p.show).map(([k, l]) => `<label class="chk"><input type="checkbox" data-show="${k}" ${show[k] !== false ? 'checked' : ''}> ${esc(l)}</label>`).join('')}</div>
    ${p.link ? `<a class="btn small ghost" href="${p.link[0]}">${esc(p.link[1])}</a>` : ''}
  </div>`;
}

// La zone de la page sert aussi aux autres pages : rien à faire si la page Overlays n'est plus affichée.
const onPage = () => !!(root?.isConnected && root.querySelector('#ov-body'));

function draw() {
  if (!onPage()) return;
  root.querySelector('#ov-body').innerHTML = `
    <div class="grid c3 ov-top">${launchCard()}${layoutCard()}${sizeCard()}</div>
    <h2 class="sec-title">Contenu des panneaux</h2>
    <div class="grid c2">${PANELS.map(panelCard).join('')}</div>
    <h2 class="sec-title">Apparence</h2>
    <div class="card">${overlayColorsHtml()}</div>`;
  drawOverlayColors(root);
  bind();
}

function bind() {
  const b = root.querySelector('#ov-body');
  b.querySelector('#ov-start').addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    await firstRelicChoice();
    try {
      st = await api.overlayStart();
      toast('Overlays lancés (quelques secondes pour apparaître).');
    } catch (err) {
      toast(err.message, 'bad');
    }
    draw();
  });
  b.querySelector('#ov-stop').addEventListener('click', async () => {
    st = await api.overlayStop().catch(() => st);
    draw();
  });
  b.querySelector('#ov-place').addEventListener('click', async () => {
    try {
      const on = !st?.placing;
      if (on && !st?.running) st = await api.overlayStart();
      st = await api.overlayPlacement(on);
      if (on) toast('Panneaux affichés pendant 3 minutes pour les placer.');
    } catch (err) {
      toast(err.message, 'bad');
    }
    draw();
  });
  b.querySelector('#ov-reset')?.addEventListener('click', () => save(Object.fromEntries(PANELS.map((p) => [p.k, { resetPos: true }]))).then(() => toast('Positions réinitialisées.')));
  b.querySelectorAll('[data-flag]').forEach((i) => i.addEventListener('change', () => save({ [i.dataset.flag]: i.checked })));
  b.querySelectorAll('input[name="ov-layout"]').forEach((i) => i.addEventListener('change', () => save({ layout: i.value })));
  b.querySelectorAll('input[name="ov-anchor"]').forEach((i) => i.addEventListener('change', () => save({ anchor: i.value })));
  b.querySelectorAll('[data-num]').forEach((i) => {
    const out = b.querySelector(`[data-out="${i.dataset.num}"]`);
    i.addEventListener('input', () => (out.textContent = i.value + i.dataset.suffix));
    i.addEventListener('change', () => save({ [i.dataset.num]: +i.value }));
  });
  b.querySelectorAll('[data-move]').forEach((btn) => btn.addEventListener('click', () => {
    const c = cfg();
    const order = [...PANELS].sort((x, y) => (c[x.k]?.order ?? 0) - (c[y.k]?.order ?? 0)).map((x) => x.k);
    const k = btn.closest('[data-k]').dataset.k;
    const i = order.indexOf(k);
    const j = i + +btn.dataset.move;
    if (j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    save(Object.fromEntries(order.map((x, n) => [x, { order: n }])));
  }));
  b.querySelectorAll('[data-visible]').forEach((i) => i.addEventListener('change', () => save({ [i.dataset.visible]: { visible: i.checked } })));
  b.querySelectorAll('.ov-panel').forEach((card) => card.querySelectorAll('[data-show]').forEach((i) => i.addEventListener('change', () => {
    save({ [card.dataset.panel]: { show: { [i.dataset.show]: i.checked } } });
  })));
}

export function render(el) {
  root = el;
  el.innerHTML = `
    <div class="page-head"><div><h1>Overlays</h1><p>Panneaux en jeu : À faire, mission en cours, reliques et routine. Disposition, taille, texte, couleurs et informations affichées par chacun.</p></div></div>
    <div id="ov-body"></div>`;
  draw();
  api.overlayStatus().then((s) => {
    st = s;
    draw();
  }).catch(() => {});
  // Statut (lancés, connectés, placement) suivi avec les nouvelles du serveur.
  const onLive = (e) => {
    if (!onPage() || root !== el) return document.removeEventListener('live', onLive);
    const o = e.detail?.overlay;
    if (!o) return;
    const changed = !st || o.connected !== st.connected || o.running !== st.running || o.placing !== st.placing || o.display !== st.display || o.error !== st.error;
    st = { ...st, ...o };
    if (changed && !root.querySelector('input[type=range]:active')) draw();
  };
  document.addEventListener('live', onLive);
}
