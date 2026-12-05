// Mises à jour de l'application (server/update.js) : section « Mise à jour » des Paramètres
// (version installée, recherche, vérification automatique, nouveautés), fenêtre de la nouvelle
// version (notes, téléchargement et installation avec redémarrage) et entrée du menu.
import { api } from '../api.js';
import { lang } from '../i18n.js';
import { esc, toast, openModal } from '../ui.js';

const REFRESH_ICON = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>';
const mb = (n) => Math.max(1, Math.round(n / 1048576));

// --- Notes de version (Markdown simple : titres, listes, **gras**, `code`, liens) -------------
function inline(t) {
  return esc(t)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`(.+?)`/g, '<code>$1</code>')
    .replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
}

// Partie des notes dans la langue de l'interface (« What's new » ou « Nouveautés ») ; ce qui suit
// la liste (installeur, mentions) reste sur la page GitHub.
function section(md) {
  const lines = String(md || '').replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/);
  const heads = lines.map((l, i) => (/^#{1,6}\s/.test(l.trim()) ? i : -1)).filter((i) => i >= 0);
  const want = lang() === 'en' ? /what.?s new/i : /nouveaut/i;
  const start = heads.find((i) => want.test(lines[i]));
  const body = start == null ? lines : lines.slice(start + 1, heads.find((i) => i > start) ?? lines.length);
  const out = [];
  let listSeen = false;
  let blank = false;
  for (const raw of body) {
    const l = raw.trim();
    if (/^\*\*Full Changelog\*\*/i.test(l)) break;
    if (!l) {
      blank = true;
      out.push('');
      continue;
    }
    const item = /^[-*]\s+/.test(l);
    if (start != null && listSeen && blank && !item) break;
    if (item) listSeen = true;
    blank = false;
    out.push(l);
  }
  return out;
}

export function notesHtml(md, { flat = false } = {}) {
  let html = '';
  let inList = false;
  const close = () => {
    if (inList) html += '</ul>';
    inList = false;
  };
  for (const l of section(md)) {
    if (!l) {
      close();
      continue;
    }
    const m = l.match(/^[-*]\s+(.*)$/);
    if (m) {
      if (!inList) html += '<ul>';
      inList = true;
      html += `<li>${inline(m[1])}</li>`;
    } else {
      close();
      html += /^#/.test(l) ? `<p><strong>${inline(l.replace(/^#+\s*/, ''))}</strong></p>` : `<p>${inline(l)}</p>`;
    }
  }
  close();
  return html ? `<div class="upd-notes${flat ? ' flat' : ''}" translate="no">${html}</div>` : '';
}

// --- Section « Mise à jour » des Paramètres ---------------------------------------------------
let notesCache = null;
let drawnState = null;

const stamp = (t) => new Date(t).toLocaleString(lang() === 'en' ? 'en-GB' : 'fr-FR', { dateStyle: 'short', timeStyle: 'short' });

export async function drawUpdateBox(box) {
  if (!box) return;
  let u;
  try {
    u = await api.update();
    if (!notesCache) notesCache = await api.updateNotes().catch(() => ({ versions: [] }));
  } catch (e) {
    box.innerHTML = `<div class="notice bad">${esc(e.message)}</div>`;
    return;
  }
  if (!box.isConnected) return;
  drawnState = u.state;
  const busy = ['available', 'downloading', 'installing'].includes(u.state);
  const line = {
    checking: 'Recherche en cours…',
    available: `Nouvelle version ${u.latest?.version} disponible.`,
    downloading: 'Téléchargement de la nouvelle version…',
    installing: 'Installation de la nouvelle version…',
    uptodate: 'TennoPath est à jour.',
    error: u.error || 'Vérification impossible.',
  }[u.state] || 'Pas encore vérifié.';
  const versions = notesCache.versions || [];
  const mine = versions.find((v) => v.version === u.current);
  const before = versions.filter((v) => v !== mine && (!mine || versions.indexOf(v) > versions.indexOf(mine)));
  const title = (v) => (v.date ? `Nouveautés de la version ${v.version} (${v.date})` : `Nouveautés de la version ${v.version}`);
  box.innerHTML = `
    <div class="upd-head">
      <div>
        <strong>Version installée : <span translate="no">${esc(u.current)}</span></strong>
        <small class="muted"><span class="${u.state === 'error' ? 'bad' : ''}">${esc(line)}</span>${u.checkedAt ? ` <span>(vérifiée le ${esc(stamp(u.checkedAt))})</span>` : ''}</small>
      </div>
      ${busy
        ? '<button type="button" class="primary" id="upd-open">Voir la mise à jour</button>'
        : `<button type="button" id="upd-check" ${u.state === 'checking' ? 'disabled' : ''}>${REFRESH_ICON}<span>Rechercher une mise à jour</span></button>`}
    </div>
    <div class="upd-auto">
      <div>
        <strong>Vérifier automatiquement</strong>
        <small class="muted">Au démarrage puis toutes les 6 heures, TennoPath regarde s'il existe une nouvelle version sur GitHub. Rien n'est installé sans votre accord.</small>
      </div>
      <label class="switch"><input type="checkbox" id="upd-auto" aria-label="Vérifier automatiquement" ${u.auto ? 'checked' : ''}><span></span></label>
    </div>
    <div class="upd-current">
      <strong>${esc(mine ? title(mine) : `Nouveautés de la version ${u.current}`)}</strong>
      ${(mine && notesHtml(mine.notes)) || '<p class="muted" style="margin:0">Pas de notes pour cette version.</p>'}
      ${before.length ? `<details><summary class="muted"><small>Versions précédentes</small></summary>${before.map((v) => `<p style="margin:10px 0 6px"><strong>${esc(title(v))}</strong></p>${notesHtml(v.notes, { flat: true })}`).join('')}</details>` : ''}
    </div>`;
  box.querySelector('#upd-open')?.addEventListener('click', () => openUpdate(u));
  box.querySelector('#upd-check')?.addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    try {
      const s = await api.updateCheck();
      if (s.state === 'available') openUpdate(s);
      else toast(s.state === 'uptodate' ? `TennoPath ${s.current} est à jour.` : s.error || 'Vérification impossible.', s.state === 'uptodate' ? '' : 'bad');
    } catch (err) {
      toast(err.message, 'bad');
    }
    drawUpdateBox(box);
  });
  box.querySelector('#upd-auto').addEventListener('change', async (e) => {
    try {
      await api.updateConfig({ auto: e.target.checked });
      toast(e.target.checked ? 'Vérification automatique activée.' : 'Vérification automatique désactivée.');
    } catch (err) {
      toast(err.message, 'bad');
    }
    // une première vérification part tout de suite : on l'affiche quand elle se termine
    setTimeout(() => drawUpdateBox(box), 2500);
  });
}

// Suivi en direct : la section se redessine quand l'état change (vérification automatique…).
export function onUpdateLive(box, brief) {
  if (box?.isConnected && brief && brief.state !== drawnState && brief.state !== 'checking') drawUpdateBox(box);
}

// --- Fenêtre de la nouvelle version --------------------------------------------------------------
export function openUpdate(u) {
  if (!u?.latest) return;
  const l = u.latest;
  openModal(`
    <div class="modal-head"><h2 style="margin:0">TennoPath ${esc(l.version)} est disponible</h2><button data-close>Fermer</button></div>
    <div class="stack">
      <p style="margin:0">${l.size ? `Vous avez la version ${esc(u.current)}. La nouvelle version ${esc(l.version)} est prête (${mb(l.size)} Mo).` : `Vous avez la version ${esc(u.current)}. La nouvelle version ${esc(l.version)} est prête.`}</p>
      ${notesHtml(l.notes) || ''}
      ${u.installable
        ? '<p class="muted" style="margin:0"><small>TennoPath télécharge la nouvelle version depuis GitHub, l\'installe à la place de l\'ancienne puis se rouvre tout seul (environ une minute). Vos données (réglages, inventaire, builds, liste à faire) ne sont pas touchées.</small></p>'
        : `<div class="notice">${esc(u.reason || '')}</div>`}
      <div id="upd-progress"></div>
      <div class="row" style="justify-content:flex-end">
        <button type="button" data-close>Plus tard</button>
        <a class="btn" href="${esc(l.url)}" target="_blank" rel="noopener">Voir sur GitHub</a>
        ${u.installable ? '<button type="button" class="primary" id="upd-go">Mettre à jour et redémarrer</button>' : ''}
      </div>
    </div>`, {
    onMount: (root) => {
      const out = root.querySelector('#upd-progress');
      const go = root.querySelector('#upd-go');
      const follow = async () => {
        for (;;) {
          let s;
          try {
            s = await api.update();
          } catch {
            return; // l'application se ferme pour l'installation
          }
          if (!out.isConnected) return;
          if (s.state === 'downloading') {
            const p = s.progress || {};
            const pc = p.total ? Math.round((p.done / p.total) * 100) : 0;
            out.innerHTML = `<div class="progress"><span style="width:${pc}%"></span></div><p class="muted" style="margin:6px 0 0"><small>${p.total ? `Téléchargement : ${mb(p.done || 0)} / ${mb(p.total)} Mo` : 'Téléchargement…'}</small></p>`;
          } else if (s.state === 'installing') {
            out.innerHTML = `<div class="notice info"><strong>Installation de TennoPath ${esc(l.version)}…</strong><br><small>TennoPath se ferme et se rouvre tout seul sur la nouvelle version.</small></div>`;
          } else {
            out.innerHTML = s.error ? `<div class="notice bad">${esc(s.error)}</div>` : '';
            if (go) go.disabled = false;
            return;
          }
          await new Promise((r) => setTimeout(r, 600));
        }
      };
      go?.addEventListener('click', async () => {
        go.disabled = true;
        try {
          await api.updateInstall();
        } catch (e) {
          out.innerHTML = `<div class="notice bad">${esc(e.message)}</div>`;
          go.disabled = false;
          return;
        }
        follow();
      });
      if (['downloading', 'installing'].includes(u.state)) {
        if (go) go.disabled = true;
        follow();
      }
    },
  });
}

// --- Entrée « Mise à jour » du menu, et message après une mise à jour ----------------------------
let announced = null;
export function renderUpdateLink(brief) {
  const a = document.getElementById('nav-update');
  if (!a) return;
  const v = brief?.version;
  a.hidden = !v;
  if (!v) return;
  a.innerHTML = `Mise à jour<small>Version ${esc(v)} disponible</small>`;
  if (announced !== v && brief.state === 'available') {
    announced = v;
    toast(`TennoPath ${v} est disponible : Paramètres › Mise à jour.`);
  }
}

export async function openUpdateFromMenu() {
  try {
    openUpdate(await api.update());
  } catch (e) {
    toast(e.message, 'bad');
  }
}

export async function announceUpdated() {
  try {
    const u = await api.update();
    if (u.justUpdated) {
      toast(`TennoPath a été mis à jour en version ${u.justUpdated}.`);
      api.updateAck().catch(() => {});
    }
  } catch {}
}
