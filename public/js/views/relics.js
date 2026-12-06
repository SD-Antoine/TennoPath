import { api } from '../api.js';
import { S } from '../state.js';
import { esc, ago, toast, openModal } from '../ui.js';
import { tr, locale } from '../i18n.js';

// Page Reliques : écran des récompenses des fissures du Néant (objets de l'escouade et leur valeur)
// et historique des objets obtenus. Aussi : l'avertissement de la lecture d'écran, montré à sa
// première activation (lancement des overlays, page Paramètres, cette page).

export const MODE_LABEL = { ocr: "Lecture d'écran", inventory: "Sans lecture d'écran", off: 'Désactivé' };

// Mode réellement appliqué d'après la configuration enregistrée (voir server/relics.js).
export function relicMode() {
  const c = S.config?.relics || {};
  const chosen = ['ocr', 'inventory', 'off'].includes(c.mode) ? c.mode : null;
  return chosen === 'ocr' && !c.ocrAck ? 'inventory' : chosen || 'inventory';
}

// Avertissement : 'ocr' (accepté), 'inventory' (préférer le mode sans lecture d'écran), null (fermé).
export function ocrWarning() {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      obs.disconnect();
      resolve(v);
    };
    const root = document.getElementById('modal-root');
    const obs = new MutationObserver(() => {
      if (!root.querySelector('.modal')) finish(null);
    });
    const close = openModal(`
      <div class="modal-head"><h2 style="margin:0">Lecture de l'écran des reliques</h2><button data-close>Fermer</button></div>
      <p>Pour afficher les objets proposés à toute l'escouade et leur valeur, TennoPath lit l'écran des récompenses des reliques :</p>
      <ul class="rl-warn">
        <li>quand le journal du jeu signale cet écran, l'application capture uniquement la zone des récompenses de la fenêtre de Warframe ;</li>
        <li>le texte est lu par la reconnaissance de texte intégrée à Windows, sur ce PC ; l'image n'est ni enregistrée ni envoyée ;</li>
        <li>rien n'est lu dans la mémoire du jeu, rien n'y est injecté et aucune action n'est faite à votre place.</li>
      </ul>
      <div class="notice warn">Des outils fonctionnant de la même façon existent depuis des années (WFInfo, par exemple). TennoPath n'est pas affilié à Digital Extremes, qui ne garantit pas les outils tiers : vous l'utilisez sous votre responsabilité.</div>
      <p class="muted"><small>Warframe doit être en mode d'affichage sans bordure (borderless) ou fenêtré. Vous pourrez changer de mode à tout moment dans Paramètres › Suivi des reliques.</small></p>
      <div class="row" style="justify-content:flex-end;margin-top:12px">
        <button data-act="inventory">Utiliser sans lecture d'écran</button>
        <button data-act="ocr" class="primary">Activer la lecture d'écran</button>
      </div>`, {
      onMount: (m) => {
        m.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => {
          finish(b.dataset.act);
          close();
        }));
      },
    });
    obs.observe(root, { childList: true });
  });
}

// Changement de mode ; la lecture d'écran passe par l'avertissement tant qu'il n'a pas été accepté.
// Renvoie l'état du suivi, ou null si le joueur a fermé l'avertissement sans choisir.
export async function setRelicMode(mode) {
  let patch = { mode };
  if (mode === 'ocr' && !S.config?.relics?.ocrAck) {
    const r = await ocrWarning();
    if (!r) return null;
    patch = r === 'ocr' ? { mode: 'ocr', ack: true } : { mode: 'inventory' };
  }
  const st = await api.relicConfig(patch);
  S.config.relics = { ...(S.config.relics || {}), mode: st.cfg.chosen, ocrAck: st.cfg.ocrAck, sort: st.cfg.sort };
  return st;
}

// Première activation (lancement des overlays) : la lecture d'écran est proposée en priorité.
export async function firstRelicChoice() {
  if (S.config?.relics?.mode) return;
  try {
    const st = await setRelicMode('ocr');
    if (st) toast(st.cfg.mode === 'ocr' ? "Lecture de l'écran des reliques activée." : "Suivi des reliques sans lecture d'écran.");
  } catch (e) {
    toast(e.message, 'bad');
  }
}

// --- Page ----------------------------------------------------------------------------------------
const num = (n) => new Intl.NumberFormat(locale(), { maximumFractionDigits: Math.abs(n) < 10 && !Number.isInteger(n) ? 2 : 0 }).format(n);
const plat = (it) => (it.plat != null ? `${num(it.plat)} pl` : it.avg30 != null ? `≈ ${num(it.avg30)} pl` : '–');
const duc = (it) => (it.ducats != null ? `${num(it.ducats)} du` : '–');
const when = (t) => new Date(t).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

let timer = null;

export function render(el) {
  el.innerHTML = `
    <div class="page-head"><div><h1>Reliques</h1><p>Pendant les fissures du Néant : objets proposés à l'escouade avec leur valeur, et historique des objets obtenus.</p></div>
      <a class="btn small" href="#/parametres/reliques">Réglages du suivi</a></div>
    <div id="rl-mode" class="card stack" style="margin-bottom:14px"><p class="muted">Chargement…</p></div>
    <div class="grid c2">
      <div class="card stack" id="rl-current"></div>
      <div class="card stack" id="rl-totals"></div>
    </div>
    <div class="card stack" id="rl-history" style="margin-top:14px"></div>`;
  let last = '';
  const load = async () => {
    if (!el.querySelector('#rl-current')) return clearInterval(timer);
    try {
      const d = await api.relics();
      const sig = JSON.stringify(d);
      if (sig === last) return;
      last = sig;
      draw(el, d);
    } catch (e) {
      el.querySelector('#rl-mode').innerHTML = `<div class="notice bad">${esc(e.message)}</div>`;
    }
  };
  clearInterval(timer);
  timer = setInterval(load, 3000);
  load();
}

function draw(el, d) {
  const mode = d.cfg.mode;
  const box = el.querySelector('#rl-mode');
  const parts = [`<div class="row between"><div class="row"><strong>Suivi des reliques</strong><span class="chip ${mode === 'ocr' ? 'good' : mode === 'inventory' ? 'accent' : ''}">${MODE_LABEL[mode]}</span></div>`];
  parts.push(mode !== 'ocr' && d.available ? '<button id="rl-ocr" class="small primary">Activer la lecture d\'écran</button></div>' : '</div>');
  if (mode === 'ocr') parts.push('<p class="muted">À chaque écran des récompenses, les objets de l\'escouade s\'affichent ici et sur l\'overlay « Reliques » (lancez les overlays dans Paramètres › Overlays en jeu), le meilleur choix en tête. L\'objet obtenu est confirmé en fin de mission par la synchronisation automatique.</p>');
  if (mode === 'inventory') parts.push('<p class="muted">Sans lecture d\'écran, l\'objet donné par votre relique s\'affiche dès l\'écran des récompenses (d\'après le journal du jeu) ; les reliques ouvertes et les objets obtenus sont confirmés en fin de mission, grâce à la synchronisation automatique. Les objets des autres joueurs ne sont pas affichés.</p>');
  if (mode === 'off') parts.push('<p class="muted">Aucun suivi des reliques.</p>');
  if (mode !== 'off' && !d.autoMission) parts.push('<div class="notice warn">Activez la synchronisation automatique « fin de mission » (Paramètres › Liaison au jeu) pour connaître les objets obtenus.</div>');
  if (mode === 'ocr' && d.display === 'fullscreen') parts.push('<div class="notice bad">Warframe est en plein écran exclusif : l\'écran ne peut pas être lu et les overlays ne s\'affichent pas. Choisissez le mode d\'affichage sans bordure (borderless) ou fenêtré dans les options du jeu.</div>');
  box.innerHTML = parts.join('');
  box.querySelector('#rl-ocr')?.addEventListener('click', async () => {
    try {
      const st = await setRelicMode('ocr');
      if (st) {
        toast(st.cfg.mode === 'ocr' ? "Lecture de l'écran des reliques activée." : 'Réglage enregistré.');
        render(el);
      }
    } catch (e) {
      toast(e.message, 'bad');
    }
  });

  // Dernier écran des récompenses
  const cur = d.current || d.history.find((r) => r.items?.length || r.own || r.status === 'detected');
  const c = el.querySelector('#rl-current');
  if (!cur) {
    c.innerHTML = '<h2>Dernier écran des récompenses</h2><p class="muted">Aucun écran des récompenses depuis le lancement de l\'application. Faites une fissure du Néant : il s\'affichera ici.</p>';
  } else {
    const head = `<div class="row between"><h2 style="margin:0">Dernier écran des récompenses</h2><small class="muted">${esc(ago(cur.at))}${cur.mission?.title ? ' · <span translate="no">' + esc(cur.mission.title) + '</span>' : ''}</small></div>`;
    const relics = [
      cur.relic ? `<p>Votre relique : <strong translate="no">${esc(cur.relic.name)}</strong>${refine(cur.relic)}</p>` : '',
      cur.squad?.length > 1 ? `<p class="muted"><small>Reliques de l'escouade : <span translate="no">${cur.squad.map((x) => esc(x.name)).join(', ')}</span></small></p>` : '',
    ].join('');
    // Objets lus à l'écran, sinon au moins celui de la relique du joueur (donné par le journal du jeu).
    const items = cur.items?.length ? cur.items : cur.own ? [cur.own] : [];
    const table = items.length ? itemsTable({ ...cur, items }) : '';
    let note = '';
    if (cur.status === 'scan') note = '<p class="muted">Lecture de l\'écran…</p>';
    else if (cur.status === 'error') note = `<div class="notice bad">Lecture impossible : ${esc(cur.error || '')}</div>`;
    else if (cur.status === 'missed') note = '<p class="muted">Écran refermé avant la lecture : seuls les objets connus par le journal du jeu sont affichés.</p>';
    else if (cur.late) note = '<p class="muted">Écran non vu en direct : ajouté en fin de mission d\'après l\'inventaire.</p>';
    else if (cur.status === 'detected' && !items.length) note = `<p class="muted">Écran détecté (mode sans lecture d'écran).${cur.picked ? '' : ' L\'objet obtenu s\'affichera en fin de mission.'}</p>`;
    else if (cur.status === 'empty') note = `<p class="muted">${items.length ? 'Objets des autres joueurs non reconnus.' : 'Aucun objet reconnu sur cet écran.'}</p>`;
    const picked = cur.picked && !items.some((it) => it.uid === cur.picked.uid) ? pickedLine(cur) : '';
    c.innerHTML = head + relics + note + table + picked;
  }

  // Totaux
  const rounds = d.history;
  const got = rounds.filter((r) => r.picked);
  const sumP = got.reduce((a, r) => a + (r.picked.plat || 0), 0);
  const sumD = got.reduce((a, r) => a + (r.picked.ducats || 0), 0);
  const day = rounds.filter((r) => Date.now() - r.at < 24 * 3600 * 1000);
  el.querySelector('#rl-totals').innerHTML = `
    <h2>Bilan de l'historique</h2>
    <div class="grid c2 rl-kpis">
      <div class="card kpi"><span class="v">${num(rounds.length)}</span><span class="l">Écrans des récompenses (${num(day.length)} sur 24 h)</span></div>
      <div class="card kpi"><span class="v">${num(got.length)}</span><span class="l">Objets obtenus, confirmés en fin de mission</span></div>
      <div class="card kpi"><span class="v">${num(sumP)} pl</span><span class="l">Valeur en platine (ventes les moins chères)</span></div>
      <div class="card kpi"><span class="v">${num(sumD)}</span><span class="l">Ducats (si tout est vendu à Baro Ki'Teer)</span></div>
    </div>`;

  // Historique
  const h = el.querySelector('#rl-history');
  if (!rounds.length) {
    h.innerHTML = '<h2>Historique</h2><p class="muted">Vide pour l\'instant.</p>';
    return;
  }
  h.innerHTML = `<div class="row between"><h2 style="margin:0">Historique</h2><button id="rl-clear" class="small ghost">Effacer l'historique</button></div>
    <div class="table-wrap"><table class="mk-orders rl-hist">
      <thead><tr><th>Quand</th><th>Mission</th><th>Relique</th><th>Objet obtenu</th><th class="num">Valeur</th><th>Proposés à l'escouade</th></tr></thead>
      <tbody>${rounds.map((r) => `<tr>
        <td class="num">${esc(when(r.at))}</td>
        <td translate="no">${esc(r.mission?.title || r.mission?.node || '–')}</td>
        <td>${r.relic ? `<span translate="no">${esc(r.relic.name)}</span>${refine(r.relic)}` : '<span class="muted">–</span>'}</td>
        <td>${r.picked ? `<span translate="no">${esc(r.picked.name)}</span>` : r.own ? `<span translate="no">${esc(r.own.name)}</span> <small class="muted">non confirmé</small>` : `<span class="muted">${r.status === 'error' ? 'lecture impossible' : 'non confirmé'}</span>`}</td>
        <td class="num">${r.picked || r.own ? esc([plat(r.picked || r.own), duc(r.picked || r.own)].join(' · ')) : ''}</td>
        <td><small translate="no">${(r.items?.length ? r.items : r.own ? [r.own] : []).map((it) => `${it.best ? '★ ' : ''}${esc(it.name)} (${esc(plat(it))})`).join(', ')}</small></td>
      </tr>`).join('')}</tbody></table></div>`;
  h.querySelector('#rl-clear').addEventListener('click', async () => {
    if (!confirm(tr("Effacer tout l'historique des reliques ?"))) return;
    await api.relicClearHistory();
    toast('Historique effacé.');
    render(el);
  });
}

const refine = (x) => (x.refinement ? ` <small class="muted">${esc(x.refinement)}</small>` : '');

function pickedLine(r) {
  return `<p>Obtenu : <strong translate="no">${esc(r.picked.name)}</strong> <span class="muted">${esc([plat(r.picked), duc(r.picked)].join(' · '))}</span></p>`;
}

function itemsTable(r) {
  return `<table class="mk-orders rl-items">
    <thead><tr><th></th><th>Objet</th><th class="num">Platine</th><th class="num">Ducats</th><th class="num">Possédés</th></tr></thead>
    <tbody>${r.items.map((it) => `<tr class="${it.best ? 'rl-best' : ''}">
      <td>${it.best ? '★' : ''}</td>
      <td><span translate="no">${esc(it.name)}</span>${it.mine ? ' <small class="chip accent">votre relique</small>' : ''}${it.vaulted ? ' <small class="chip">au coffre</small>' : ''}${r.picked?.uid === it.uid ? ' <small class="chip good">obtenu</small>' : ''}</td>
      <td class="num">${esc(plat(it))}</td>
      <td class="num">${esc(duc(it))}</td>
      <td class="num">${it.owned == null ? '–' : num(it.owned)}</td>
    </tr>`).join('')}</tbody></table>
    <p class="muted"><small>Platine : vente la moins chère des joueurs connectés sur warframe.market (≈ : moyenne sur 30 jours).</small></p>`;
}
