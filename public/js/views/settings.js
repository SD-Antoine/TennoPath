import { api } from '../api.js';
import { tr, lang, LANGS } from '../i18n.js';
import { S, buildPlayer } from '../state.js';
import { esc, ago, toast, attachSearch, norm, polBadge, openModal } from '../ui.js';
import { reloadUserData, rerender } from '../app.js';
import { appearanceHtml, drawAppearance, overlayColorsHtml, drawOverlayColors } from './appearance.js';
import { ABOUT, LEGAL_PAGES, donateButton } from '../about.js';
import { relicMode, setRelicMode, firstRelicChoice } from './relics.js';
import { drawUpdateBox, onUpdateLive } from './update.js';

// Page Paramètres : liaison au jeu (méthodes, rafraîchissements automatiques), apparence, overlays,
// application de bureau, données, à propos (pages juridiques, soutien).
const SECTIONS = [['langue', 'Langue'], ['liaison', 'Liaison au jeu'], ['apparence', 'Apparence'], ['overlays', 'Overlays en jeu'], ['reliques', 'Reliques'], ['application', 'Application'], ['mise-a-jour', 'Mise à jour'], ['donnees', 'Données de jeu'], ['apropos', 'À propos']];

let showAdvanced = false;

// Réaffiche la page sans revenir en haut (la page Paramètres est longue).
function refresh() {
  const y = window.scrollY;
  rerender();
  requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo(0, y)));
}

// Synchronisation depuis le jeu (méthode 2), réutilisée par d'autres pages.
export async function syncFromGame(btn) {
  if (btn) {
    btn.disabled = true;
    btn.dataset.label = btn.textContent;
    btn.textContent = 'Lecture du jeu…';
  }
  try {
    const r = await api.syncGame();
    await reloadUserData({ refreshProfile: true });
    toast(`Inventaire synchronisé depuis le jeu${r.reused ? '' : ' (jeton de session trouvé)'}.`);
    return true;
  } catch (e) {
    toast(e.message, 'bad');
    return false;
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = btn.dataset.label;
    }
  }
}

export function render(el, args = []) {
  const cfg = S.config || {};
  const p = S.player;
  const consent = !!cfg.tokenConsent;
  const auto = { mission: true, inventory: true, interval: 0, ...(cfg.autoSync || {}) };
  const ovRaw = cfg.overlay || {};
  const ov = { locked: false, opacity: 88, onlyInGame: true, ...ovRaw, todo: { visible: true, ...(ovRaw.todo || {}) }, mission: { visible: true, ...(ovRaw.mission || {}) }, relic: { visible: true, ...(ovRaw.relic || {}) } };
  const rMode = relicMode();
  const rSort = cfg.relics?.sort === 'ducats' ? 'ducats' : 'plat';
  el.innerHTML = `
    <div class="page-head"><div><h1>Paramètres</h1><p>Liaison au compte Warframe, apparence de l'application et des overlays, données du jeu.</p></div>
      <nav class="sec-nav">${SECTIONS.map(([id, l]) => `<a href="#/parametres/${id}" class="chip">${l}</a>`).join('')}</nav></div>

    <section class="sec" id="sec-langue">
    <h2 class="sec-title" translate="no">${lang() === 'en' ? 'Language · Langue' : 'Langue · Language'}</h2>
    <div class="card">
      <div class="seg" id="lang-seg" translate="no">${Object.entries(LANGS).map(([k, l]) => `<label class="seg-opt"><input type="radio" name="lang" value="${k}" ${lang() === k ? 'checked' : ''}> ${l}</label>`).join('')}</div>
      <p class="muted" style="margin:10px 0 0">Langue de l'application, des overlays et des noms d'objets. Le changement recharge la page (quelques secondes pour préparer les noms d'objets).</p>
    </div>
    </section>

    <section class="sec" id="sec-liaison">
    <h2 class="sec-title">Liaison au jeu</h2>
    <p class="muted sec-intro">Deux façons de lier votre compte Warframe. Vous pouvez utiliser l'une, l'autre ou les deux.</p>
    <div class="card" style="margin-bottom:14px">
      <h2>Quelle méthode choisir ?</h2>
      <table>
        <thead><tr><th>Données</th><th>Méthode 1 · Profil public</th><th>Méthode 2 · Synchronisation depuis le jeu</th></tr></thead>
        <tbody>
          <tr><td>Rang de maîtrise, statistiques, complétion des missions (et Steel Path)</td><td>✓</td><td>✓ (missions)</td></tr>
          <tr><td>Warframes et armes montées en niveau</td><td>✓ (y compris celles revendues)</td><td>✓ (possédées actuellement, avec formas)</td></tr>
          <tr><td>Mods et leurs rangs (build « Mes mods »)</td><td>✗</td><td>✓</td></tr>
          <tr><td>Ressources, reliques, plans, composants, prix de revente</td><td>✗</td><td>✓</td></tr>
          <tr><td>Jeu lancé nécessaire</td><td>Non</td><td>Oui, et connecté</td></tr>
          <tr><td>Risque pour le compte</td><td><span class="chip good">Aucun</span> (API publique officielle)</td><td><span class="chip bad">Faible mais non nul</span> (voir avertissement)</td></tr>
        </tbody>
      </table>
    </div>

    <div class="grid c2">
      <div class="card stack">
        <h2>Méthode 1 · Profil public <span class="chip good">sans risque</span></h2>
        <p class="muted">Utilise le profil public de Digital Extremes (le même que celui affiché en jeu quand on consulte un joueur). Il faut votre identifiant de compte (24 caractères hexadécimaux). Il n'est affiché nulle part dans le jeu : il est rempli automatiquement après une synchronisation par la méthode 2 ; sinon, saisissez-le si vous le connaissez.</p>
        <div class="row">
          <input id="acc" placeholder="Identifiant de compte" value="${esc(cfg.accountId || '')}" style="flex:1;font-family:var(--mono)">
          <button id="save-acc" class="primary">Enregistrer et charger</button>
        </div>
        <div class="row">
          ${p?.hasProfile ? `<span class="chip good">✓ Profil chargé ${ago(p.profileFetchedAt)}${p.name ? ' – ' + esc(p.name) : ''}</span> <button id="refresh-prof" class="small">Actualiser</button>` : '<span class="chip">Profil non chargé</span>'}
        </div>
        ${S.profileError ? `<div class="notice bad">${esc(S.profileError)}</div>` : ''}
        <div id="detect" class="muted"><small>Analyse du journal du jeu…</small></div>
      </div>

      <div class="card stack">
        <h2>Méthode 2 · Synchronisation depuis le jeu <span class="chip accent">inventaire complet</span></h2>
        <p class="muted">Pendant que Warframe est lancé et que vous êtes connecté, l'application lit le jeton de session que le jeu garde en mémoire (lecture seule, rien n'est modifié), puis télécharge votre inventaire depuis l'API officielle du jeu. C'est le même principe qu'AlecaFrame.</p>
        <div class="notice bad"><strong>Avertissement.</strong> Digital Extremes n'autorise pas explicitement les programmes tiers qui lisent la mémoire du client ; ses conditions d'utilisation interdisent les outils qui interagissent avec le jeu. Aucun bannissement lié à ce type d'outil en lecture seule n'est connu, mais le risque n'est pas nul. Le jeton n'est jamais enregistré sur le disque ni envoyé ailleurs qu'aux serveurs de Warframe, et votre mot de passe n'est jamais demandé.</div>
        <label class="chk"><input type="checkbox" id="consent" ${consent ? 'checked' : ''}> J'ai lu l'avertissement et j'autorise l'application à lire le jeton de session du jeu.</label>
        <div class="row">
          <button id="sync" class="primary" ${consent ? '' : 'disabled'}>Synchroniser depuis le jeu</button>
          ${p?.hasInventory ? `<span class="chip good">✓ Inventaire à jour ${ago(p.inventoryImportedAt)}</span>` : '<span class="chip">Pas encore synchronisé</span>'}
        </div>
        <p class="muted"><small>À refaire quand vous voulez rafraîchir l'inventaire (bouton aussi présent dans « Inventaire & prix »). Si Warframe est lancé en administrateur, lancez aussi l'application en administrateur.</small></p>
      </div>
    </div>

    <div class="card stack" style="margin-top:14px">
        <h2>Rafraîchissements automatiques</h2>
        <p class="muted">Synchronise l'inventaire tout seul pendant que vous jouez : la liste à faire, le profil, l'inventaire et l'overlay se mettent à jour sans rien faire. Utilise la méthode 2${consent ? '' : ' : <strong>cochez d\'abord l\'autorisation ci-dessus</strong>'}.</p>
        <label class="chk"><input type="checkbox" data-auto="mission" ${auto.mission ? 'checked' : ''} ${consent ? '' : 'disabled'}> À chaque fin de mission (quand les récompenses sont enregistrées)</label>
        <label class="chk"><input type="checkbox" data-auto="inventory" ${auto.inventory ? 'checked' : ''} ${consent ? '' : 'disabled'}> Quand le jeu recharge l'inventaire (achats, fonderie, échanges…)</label>
        <label class="chk">Intervalle fixe, tant que le jeu est lancé :
          <select data-auto="interval" ${consent ? '' : 'disabled'}>${[0, 2, 5, 10, 15, 30, 60].map((m) => `<option value="${m}" ${+auto.interval === m ? 'selected' : ''}>${m ? 'toutes les ' + m + ' min' : 'désactivé'}</option>`).join('')}</select></label>
        <div id="live-sync" class="muted"><small>…</small></div>
        <p class="muted"><small>Le journal du jeu (EE.log) indique les débuts et fins de mission ; l'application le lit sans rien modifier. Une synchronisation = une demande d'inventaire aux serveurs de Warframe, comme le jeu le fait lui-même (au plus une toutes les 20 secondes).</small></p>
    </div>
    </section>

    <section class="sec" id="sec-apparence">
      <h2 class="sec-title">Apparence</h2>
      ${appearanceHtml()}
    </section>

    <section class="sec" id="sec-overlays">
    <h2 class="sec-title">Overlays en jeu</h2>
    <div class="grid c2">
      <div class="card stack">
        <h2>Affichage</h2>
        <p class="muted">Trois petites fenêtres par-dessus le jeu : votre liste à faire, la mission en cours (durée, rotation et prochaine récompense, objectifs disponibles ici, puis gains exacts en fin de mission) et, pendant les fissures du Néant, les reliques (objets de l'escouade et leur valeur). Elles ne lisent rien dans la mémoire du jeu et n'y injectent rien.</p>
        <div id="ov-display"></div>
        <div class="row">
          <button id="ov-start" class="primary">Lancer les overlays</button>
          <button id="ov-stop">Fermer</button>
          <span id="ov-status" class="chip">…</span>
        </div>
        <div class="row">
          <label class="chk"><input type="checkbox" data-ov="todo" ${ov.todo.visible ? 'checked' : ''}> À faire</label>
          <label class="chk"><input type="checkbox" data-ov="mission" ${ov.mission.visible ? 'checked' : ''}> Mission en cours</label>
          <label class="chk"><input type="checkbox" data-ov="relic" ${ov.relic.visible ? 'checked' : ''}> Reliques</label>
          <label class="chk"><input type="checkbox" data-ov="locked" ${ov.locked ? 'checked' : ''}> Verrouillés (les clics traversent)</label>
        </div>
        <div class="row">
          <label class="chk"><input type="checkbox" data-ov="onlyInGame" ${ov.onlyInGame ? 'checked' : ''}> Seulement quand Warframe est au premier plan</label>
          <label class="chk">Opacité <input type="range" min="40" max="100" step="5" data-ov="opacity" value="${ov.opacity}"></label>
          <button class="small ghost" id="ov-reset">Replacer à droite de l'écran</button>
        </div>
        <p class="muted"><small>Raccourcis en jeu : <code>Ctrl+Alt+T</code> à faire · <code>Ctrl+Alt+M</code> mission · <code>Ctrl+Alt+R</code> reliques · <code>Ctrl+Alt+N</code> objectif suivant · <code>Ctrl+Alt+L</code> verrouiller/déverrouiller. Les parties de chaque objectif affichées sur l'overlay se choisissent page « À faire » (icônes d'œil). Déverrouillés, les panneaux se déplacent à la souris (clic droit : menu). Réglez Warframe en <strong>plein écran sans bordure</strong> ou fenêtré : en plein écran exclusif, Windows ne peut rien afficher par-dessus. Le jeu ne publie pas les objets ramassés pendant la mission ; leur liste exacte s'affiche dès la fin de la mission (avec le rafraîchissement automatique « fin de mission »).</small></p>
      </div>
      <div class="card">${overlayColorsHtml()}</div>
    </div>
    </section>

    <section class="sec" id="sec-reliques">
    <h2 class="sec-title">Suivi des reliques</h2>
    <div class="grid c2">
      <div class="card stack">
        <h2>Mode</h2>
        <p class="muted">Pendant les fissures du Néant, à l'écran des récompenses des reliques.</p>
        <div class="rl-modes" id="rl-modes">
          ${[
            ['ocr', "Lecture de l'écran", true, "La zone des récompenses est capturée et lue sur ce PC par la reconnaissance de texte de Windows : les objets de toute l'escouade s'affichent avec leur valeur (platine, ducats) sur l'overlay « Reliques » et la page Reliques, le meilleur choix en tête. Aucune image n'est enregistrée ni envoyée."],
            ['inventory', "Sans lecture d'écran", false, "Aucune capture : les reliques ouvertes et les objets obtenus sont déduits de l'inventaire synchronisé en fin de mission (synchronisation automatique « fin de mission »). Les objets proposés à l'escouade ne sont pas connus."],
            ['off', 'Désactivé', false, 'Aucun suivi des reliques.'],
          ].map(([v, l, rec, d]) => `<label class="rl-mode"><input type="radio" name="rl-mode" value="${v}" ${rMode === v ? 'checked' : ''}><span><strong>${l}</strong>${rec ? ' <span class="chip accent">Recommandé</span>' : ''}<small>${d}</small></span></label>`).join('')}
        </div>
      </div>
      <div class="card stack">
        <h2>Meilleur choix</h2>
        <div class="seg" id="rl-sort">
          <label class="seg-opt"><input type="radio" name="rl-sort" value="plat" ${rSort === 'plat' ? 'checked' : ''}> Le plus de platine</label>
          <label class="seg-opt"><input type="radio" name="rl-sort" value="ducats" ${rSort === 'ducats' ? 'checked' : ''}> Le plus de ducats</label>
        </div>
        <h2 style="margin-top:8px">Essai de lecture</h2>
        <p class="muted">Vérifiez la lecture sur une capture de l'écran des récompenses (touches Win + Impr. écran pendant une fissure). La capture est lue sur ce PC, puis le fichier temporaire est supprimé.</p>
        <div class="row"><label class="btn small">Choisir une capture…<input type="file" id="rl-test" accept="image/png,image/jpeg" hidden></label><a class="btn small ghost" href="#/reliques">Page Reliques</a></div>
        <div id="rl-test-out"></div>
      </div>
    </div>
    </section>

    <section class="sec" id="sec-application">
      <h2 class="sec-title">Application</h2>
      <div class="card stack" id="desk-box"><p class="muted">Chargement…</p></div>
    </section>

    <section class="sec" id="sec-mise-a-jour">
      <h2 class="sec-title">Mise à jour</h2>
      <p class="muted sec-intro">La version de TennoPath et sa recherche de mises à jour.</p>
      <div class="card upd-box" id="upd-box"><p class="muted">Chargement…</p></div>
    </section>

    <section class="sec" id="sec-donnees">
    <h2 class="sec-title">Données de jeu</h2>
    <div class="card stack">
      <div class="row between"><h2 style="margin:0">Sources</h2><span class="chip">Mises à jour ${ago(S.status?.data?.builtAt)}</span></div>
      <p class="muted">Exports officiels DE et wiki via WFCD (warframe-items, worldstate-data), tables de drop officielles (drops.warframestat.us), objets warframe.market. Mise à jour automatique tous les 3 jours.</p>
      <div class="row"><button id="refresh-data" class="small">Mettre à jour maintenant</button><span class="spacer"></span><button id="adv" class="small ghost">${showAdvanced ? 'Masquer les options avancées' : 'Options avancées'}</button></div>
      <div id="adv-box" ${showAdvanced ? '' : 'hidden'}>
        <h3 style="margin-top:10px">Importer un export d'inventaire</h3>
        <p class="muted"><small>Uniquement si vous possédez déjà un fichier JSON d'inventaire exporté par un autre outil. Le jeu lui-même n'enregistre pas ce fichier sur votre PC.</small></p>
        <div class="row"><label class="btn small">Choisir un fichier JSON<input type="file" id="file" accept=".json,application/json" hidden></label>
          ${p?.hasInventory ? '<button id="clear-inv" class="small ghost">Supprimer l\'inventaire enregistré</button>' : ''}</div>
        <h3 style="margin-top:14px">Dernier recours</h3>
        <div class="row"><button id="manual" class="small ghost">Saisie manuelle des mods…</button></div>
      </div>
    </div>
    </section>

    <section class="sec" id="sec-apropos">
      <h2 class="sec-title">À propos</h2>
      <div class="card stack">
        <div class="row between"><div class="row"><strong style="font-size:16px">${esc(ABOUT.appName)}</strong><span class="chip" id="app-version">version ${esc(S.desktop?.version || '…')}</span></div>${donateButton()}</div>
        <p class="muted" style="margin:0">Application gratuite et open source (licence MIT), <strong>non officielle</strong> : elle n'est ni affiliée ni approuvée par Digital Extremes Ltd. Warframe est une marque de Digital Extremes Ltd.</p>
        <div class="row">${LEGAL_PAGES.map(([k, l]) => `<a class="btn small" href="#/legal/${k}">${esc(l)}</a>`).join('')}${ABOUT.repo ? `<a class="btn small ghost" href="${esc(ABOUT.repo)}" target="_blank" rel="noopener">Code source</a>` : ''}</div>
      </div>
    </section>`;

  drawAppearance(el);
  drawOverlayColors(el);
  const loading = [drawDesktop(el), drawUpdateBox(el.querySelector('#upd-box'))];
  const target = SECTIONS.some(([id]) => id === args[0]) ? el.querySelector('#sec-' + args[0]) : null;
  if (target) {
    requestAnimationFrame(() => target.scrollIntoView({ block: 'start' }));
    // les sections remplies ensuite (Application, Mise à jour) décalent la page : on y revient
    Promise.all(loading).then(() => target.isConnected && requestAnimationFrame(() => target.scrollIntoView({ block: 'start' })));
  }

  api.detect().then((d) => {
    const box = el.querySelector('#detect');
    if (!d.found) {
      box.innerHTML = '<small>Journal du jeu introuvable : lancez Warframe une fois sur ce PC.</small>';
      return;
    }
    box.innerHTML = `<small>Jeu détecté sur ce PC : <strong>${esc(d.name || '—')}</strong>${d.clan ? ' · clan ' + esc(d.clan) : ''} · ${esc(d.client || '')} / ${esc(d.language || '')} <span class="muted">(journal modifié ${ago(d.modified)})</span></small>`;
    if (d.accountId && !cfg.accountId) el.querySelector('#acc').value = d.accountId;
  }).catch(() => {});

  el.querySelector('#save-acc').addEventListener('click', async () => {
    try {
      await api.saveConfig({ accountId: el.querySelector('#acc').value.trim() });
      await reloadUserData({ refreshProfile: true });
      toast(S.player.hasProfile ? 'Profil chargé.' : 'Identifiant enregistré.');
    } catch (e) {
      toast(e.message, 'bad');
    }
    refresh();
  });
  el.querySelector('#refresh-prof')?.addEventListener('click', async () => {
    await reloadUserData({ refreshProfile: true });
    toast('Profil actualisé.');
    refresh();
  });
  el.querySelector('#consent').addEventListener('change', async (e) => {
    await api.saveConfig({ tokenConsent: e.target.checked });
    S.config.tokenConsent = e.target.checked;
    el.querySelector('#sync').disabled = !e.target.checked;
    el.querySelectorAll('[data-auto]').forEach((x) => (x.disabled = !e.target.checked));
  });
  el.querySelector('#sync').addEventListener('click', async (e) => {
    if (await syncFromGame(e.currentTarget)) refresh();
  });
  el.querySelector('#refresh-data').addEventListener('click', async () => {
    await api.refreshData();
    toast('Mise à jour lancée, rechargement…');
    setTimeout(() => location.reload(), 800);
  });
  el.querySelector('#adv').addEventListener('click', () => {
    showAdvanced = !showAdvanced;
    refresh();
  });
  el.querySelector('#file').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      await api.importInventory(JSON.parse((await f.text()).replace(/^﻿/, '')));
      await reloadUserData({ refreshProfile: true });
      toast('Inventaire importé.');
      refresh();
    } catch (err) {
      toast('Import impossible : ' + err.message, 'bad');
    }
  });
  el.querySelector('#clear-inv')?.addEventListener('click', async () => {
    if (!confirm(tr("Supprimer l'inventaire enregistré dans l'application ?"))) return;
    await api.clearInventory();
    await reloadUserData();
    refresh();
  });
  el.querySelector('#manual').addEventListener('click', () => openManualMods());

  // Rafraîchissements automatiques
  el.querySelectorAll('[data-auto]').forEach((inp) => inp.addEventListener('change', async () => {
    const k = inp.dataset.auto;
    const v = inp.type === 'checkbox' ? inp.checked : +inp.value;
    try {
      S.config = await api.saveConfig({ autoSync: { [k]: v } });
      toast('Réglage enregistré.');
    } catch (e) {
      toast(e.message, 'bad');
    }
  }));
  // Overlays
  const ovSave = async (patch) => {
    try {
      const st = await api.overlayConfig(patch);
      S.config.overlay = st.cfg;
      drawOverlay(el, st);
    } catch (e) {
      toast(e.message, 'bad');
    }
  };
  el.querySelectorAll('[data-ov]').forEach((inp) => inp.addEventListener('change', () => {
    const k = inp.dataset.ov;
    if (k === 'todo' || k === 'mission' || k === 'relic') ovSave({ [k]: { visible: inp.checked } });
    else if (k === 'opacity') ovSave({ opacity: +inp.value });
    else ovSave({ [k]: inp.checked });
  }));
  // Langue : enregistrée par le serveur, qui prépare les noms d'objets ; la page se recharge
  // et attend qu'ils soient prêts.
  el.querySelector('#lang-seg')?.addEventListener('change', async (e) => {
    const l = e.target.value;
    if (l === lang()) return;
    try {
      await api.saveConfig({ lang: l });
      toast(l === 'en' ? 'Preparing the language…' : 'Préparation de la langue…');
      setTimeout(() => location.reload(), 300);
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  el.querySelector('#ov-reset').addEventListener('click', () => ovSave({ todo: { resetPos: true }, mission: { resetPos: true }, relic: { resetPos: true } }).then(() => toast('Positions réinitialisées : relancez les overlays pour les appliquer.')));
  el.querySelector('#ov-start').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    // Première activation : choix du suivi des reliques (lecture d'écran proposée en priorité)
    await firstRelicChoice();
    syncRelicRadios(el);
    try {
      drawOverlay(el, await api.overlayStart());
      toast('Overlays lancés (quelques secondes pour apparaître).');
    } catch (err) {
      toast(err.message, 'bad');
    }
    btn.disabled = false;
  });
  // Suivi des reliques
  el.querySelectorAll('input[name="rl-mode"]').forEach((inp) => inp.addEventListener('change', async () => {
    try {
      const st = await setRelicMode(inp.value);
      if (st) toast(st.cfg.mode === inp.value ? 'Réglage enregistré.' : "Suivi des reliques sans lecture d'écran.");
    } catch (err) {
      toast(err.message, 'bad');
    }
    syncRelicRadios(el);
  }));
  el.querySelector('#rl-sort').addEventListener('change', async (e) => {
    try {
      const st = await api.relicConfig({ sort: e.target.value });
      S.config.relics = { ...(S.config.relics || {}), sort: st.cfg.sort };
      toast('Réglage enregistré.');
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  el.querySelector('#rl-test').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) testRelicCapture(el.querySelector('#rl-test-out'), file);
  });
  el.querySelector('#ov-stop').addEventListener('click', async () => drawOverlay(el, await api.overlayStop()));

  const onLive = (e) => {
    if (!el.querySelector('#live-sync')) return document.removeEventListener('live', onLive);
    drawLive(el, e.detail);
    onUpdateLive(el.querySelector('#upd-box'), e.detail?.update);
  };
  document.addEventListener('live', onLive);
  api.live().then((d) => drawLive(el, d)).catch(() => {});
}

// Application de bureau : ouverture au lancement de Warframe, dossier des données.
async function drawDesktop(el) {
  const box = el.querySelector('#desk-box');
  if (!box) return;
  let d = S.desktop;
  try {
    d = S.desktop = await api.desktop();
  } catch {}
  if (!box.isConnected) return;
  const ver = el.querySelector('#app-version');
  if (ver && d?.version) ver.textContent = 'version ' + d.version;
  if (!d?.available) {
    box.innerHTML = `<h2 style="margin:0">Application installée</h2>
      <p class="muted" style="margin:0">Ces réglages concernent l'application installée (<strong>TennoPath.exe</strong>) : ouverture automatique au lancement de Warframe, fenêtre normale ou réduite, icône dans la zone de notification. Vous utilisez actuellement la version lancée depuis les sources (Lancer.bat ou <code>npm start</code>).</p>`;
    return;
  }
  box.innerHTML = `
    <h2 style="margin:0">Lancement avec Warframe</h2>
    <label class="chk"><input type="checkbox" id="dk-game" ${d.withGame ? 'checked' : ''}> Ouvrir l'application au lancement de Warframe</label>
    <div class="seg" id="dk-modes">
      <label class="seg-opt"><input type="radio" name="dk-mode" value="normal" ${d.openMode !== 'minimized' ? 'checked' : ''} ${d.withGame ? '' : 'disabled'}> Fenêtre normale</label>
      <label class="seg-opt"><input type="radio" name="dk-mode" value="minimized" ${d.openMode === 'minimized' ? 'checked' : ''} ${d.withGame ? '' : 'disabled'}> Réduite dans la barre des tâches</label>
    </div>
    <p class="muted" style="margin:0"><small>Pour repérer le lancement du jeu, l'application démarre avec Windows <strong>sans ouvrir de fenêtre</strong> : seule son icône apparaît dans la zone de notification (près de l'horloge). Elle vérifie toutes les 4 secondes si Warframe est lancé, sans rien lire dans le jeu. Fermer la fenêtre la laisse dans la zone de notification ; clic droit sur l'icône › Quitter pour l'arrêter.</small></p>
    ${d.packaged ? (d.withGame && !d.loginItem ? '<div class="notice bad">Windows n\'a pas accepté le démarrage automatique : vérifiez Paramètres Windows › Applications › Démarrage.</div>' : '') : '<div class="notice">Version de développement : le démarrage avec Windows n\'est activé que dans l\'application installée (la surveillance du jeu fonctionne tant que la fenêtre est ouverte ou réduite dans la zone de notification).</div>'}
    <h2 style="margin:8px 0 0">Données</h2>
    <div class="row"><button type="button" class="small" id="dk-data">Ouvrir le dossier des données</button><code>${esc(d.dataDir || '')}</code></div>
    <p class="muted" style="margin:0"><small>Réglages, inventaire, builds, liste à faire, thème, images choisies et cache des données du jeu. Rien n'est envoyé à l'éditeur de l'application (voir la politique de confidentialité).</small></p>`;
  const save = async (patch) => {
    try {
      S.desktop = await api.saveDesktop(patch);
      drawDesktop(el);
      toast('Réglage enregistré.');
    } catch (e) {
      toast(e.message, 'bad');
    }
  };
  box.querySelector('#dk-game').addEventListener('change', (e) => save({ withGame: e.target.checked }));
  box.querySelectorAll('input[name="dk-mode"]').forEach((r) => r.addEventListener('change', () => save({ openMode: r.value })));
  box.querySelector('#dk-data').addEventListener('click', () => api.openDataFolder().catch((e) => toast(e.message, 'bad')));
}

function drawOverlay(el, st) {
  const box = el.querySelector('#ov-status');
  if (!box || !st) return;
  const disp = el.querySelector('#ov-display');
  if (disp) {
    const html = st.display === 'fullscreen'
      ? '<div class="notice bad">Warframe est réglé en plein écran exclusif : Windows ne peut rien afficher par-dessus le jeu, et l\'écran des reliques ne peut pas être lu. Choisissez le mode d\'affichage sans bordure (borderless) ou fenêtré dans les options d\'affichage du jeu.</div>'
      : '';
    if (disp.innerHTML !== html) disp.innerHTML = html;
  }
  box.className = 'chip ' + (st.connected ? 'good' : st.running ? 'accent' : '');
  box.textContent = st.connected ? '✓ affichés' : st.running ? 'démarrage…' : st.error ? 'erreur : ' + st.error : 'fermés';
}

function drawLive(el, d) {
  if (!d) return;
  drawOverlay(el, d.overlay);
  const box = el.querySelector('#live-sync');
  if (!box) return;
  const s = d.sync || {};
  const lines = [];
  lines.push(`Jeu : ${d.game?.running ? '<span class="good">en cours</span>' + (d.game.player ? ' (' + esc(d.game.player) + ')' : '') : 'non lancé'}${d.mission ? ` · mission en cours : <strong>${esc(d.mission.title || '')}</strong>` : ''}`);
  lines.push(`Dernière synchronisation : ${s.lastOk ? ago(s.lastOk) + (s.lastReason ? ' (' + esc(s.lastReason) + ')' : '') : 'aucune depuis le lancement de l\'application'}${s.running ? ' · <strong>en cours…</strong>' : ''}`);
  if (s.lastError) lines.push(`<span class="bad">Dernier échec : ${esc(s.lastError)}</span>`);
  if (d.lastMission) {
    const g = (d.lastMission.gains || []).filter((x) => x.delta > 0 && !String(x.uid).startsWith('@')).slice(0, 6);
    lines.push(`Dernière mission : ${esc(d.lastMission.title || '')}${g.length ? ' — ' + g.map((x) => '+' + x.delta + ' ' + esc(x.name)).join(', ') : ''}`);
  }
  box.innerHTML = lines.map((l) => `<small>${l}</small>`).join('<br>');
}

// Boutons du mode des reliques : alignés sur le mode réellement appliqué (avertissement refusé…).
function syncRelicRadios(el) {
  const m = relicMode();
  el.querySelectorAll('input[name="rl-mode"]').forEach((i) => (i.checked = i.value === m));
}

// Lecture d'essai d'une capture de l'écran des récompenses.
async function testRelicCapture(out, file) {
  out.innerHTML = '<p class="muted">Lecture de la capture…</p>';
  try {
    const r = await api.relicTest(file);
    const items = r.items || [];
    out.innerHTML = `
      ${items.length
        ? `<div class="notice info">${items.length} objet${items.length > 1 ? 's' : ''} reconnu${items.length > 1 ? 's' : ''} :</div>
           <ul class="rl-warn">${items.map((it, i) => `<li>${it.best ? '★ ' : ''}<strong translate="no">${esc(it.name)}</strong> <span class="muted">${esc([it.plat != null ? it.plat + ' pl' : null, it.ducats != null ? it.ducats + ' du' : null].filter(Boolean).join(' · '))}</span><br><small class="muted">Texte lu : <span translate="no">« ${esc(r.read[i]?.text || '')} »</span> (${r.read[i]?.score ?? '?'} %)</small></li>`).join('')}</ul>`
        : '<div class="notice bad">Aucun objet reconnu. Vérifiez que la capture montre l\'écran des récompenses des reliques, en plein écran.</div>'}
      <details><summary class="muted"><small>Texte lu (${esc(r.size?.join('×') || '')}, ${r.passes} lecture${r.passes > 1 ? 's' : ''}, langue ${esc(r.lang || '')})</small></summary><pre class="rl-raw" translate="no">${esc((r.lines || []).join('\n'))}</pre></details>`;
  } catch (e) {
    out.innerHTML = `<div class="notice bad">${esc(e.message)}</div>`;
  }
}

// Saisie manuelle des mods : dernier recours, uniquement dans une fenêtre dédiée.
function openManualMods() {
  const manual = { ...(S.config?.manualMods || {}) };
  openModal(`
    <div class="modal-head"><h2 style="margin:0">Saisie manuelle des mods</h2><button data-close>Fermer</button></div>
    <p class="muted">Dernier recours si aucune méthode de liaison n'est possible. ${S.player?.hasInventory ? '<strong>Un inventaire est déjà enregistré : cette liste est ignorée.</strong>' : 'Ces mods seront utilisés par le build « Mes mods ».'}</p>
    <input id="mod-search" placeholder="Ajouter un mod…" style="width:100%">
    <div id="manual-list" class="tag-list" style="margin-top:10px"></div>`, {
    onMount: (root) => {
      const list = root.querySelector('#manual-list');
      const draw = () => {
        const ids = Object.keys(manual);
        list.innerHTML = ids.length
          ? ids.map((id) => {
            const m = S.idx.mods[id];
            if (!m) return '';
            return `<span class="chip">${polBadge(m.pol)} ${esc(m.name)}
              <select data-rank="${esc(id)}">${Array.from({ length: (m.max || 0) + 1 }, (_, r) => `<option ${+manual[id] === r ? 'selected' : ''}>${r}</option>`).join('')}</select>
              <button class="small ghost" data-del="${esc(id)}">×</button></span>`;
          }).join('')
          : '<small class="muted">Aucun mod saisi.</small>';
      };
      const save = async () => {
        await api.saveConfig({ manualMods: manual });
        S.config.manualMods = { ...manual };
        buildPlayer();
      };
      draw();
      list.addEventListener('change', (e) => {
        const id = e.target.dataset.rank;
        if (id) {
          manual[id] = +e.target.value;
          save();
        }
      });
      list.addEventListener('click', (e) => {
        const id = e.target.dataset.del;
        if (id) {
          delete manual[id];
          draw();
          save();
        }
      });
      attachSearch(root.querySelector('#mod-search'), {
        source: (q) => {
          const n = norm(q);
          if (n.length < 2) return [];
          return S.bundle.mods.filter((m) => (norm(m.name).includes(n) || norm(m.en).includes(n)) && !manual[m.id]).slice(0, 25);
        },
        render: (m) => `${polBadge(m.pol)} ${esc(m.name)}`,
        onPick: (m) => {
          manual[m.id] = m.max || 0;
          root.querySelector('#mod-search').value = '';
          draw();
          save();
        },
      });
      root.querySelector('#mod-search').focus();
    },
  });
}
