// Page « Missions » en trois onglets : Index (nœuds de la carte avec leurs récompenses et
// ressources, butin estimé avec les bonus actifs en jeu), Routine (activités à refaire chaque jour
// ou chaque semaine) et À faire (objectifs suivis).
import * as index from './missions.js';
import * as routine from './routine.js';
import * as todo from './todo.js';

const TABS = [
  {
    key: '', label: 'Index', view: index,
    desc: "Encyclopédie des nœuds de la carte : récompenses de fin de mission (par rotation), ressources trouvables, niveau et ennemis, avec le butin estimé selon vos bonus actifs en jeu.",
  },
  {
    key: 'routine', label: 'Routine', view: routine, overlay: true,
    desc: "Vos activités de chaque jour et de chaque semaine : missions à nombre limité (sortie, chasse à l'Archonte, Netracells…) et missions de votre choix, avec le temps restant avant la remise à zéro.",
  },
  {
    key: 'a-faire', label: 'À faire', view: todo, overlay: true,
    desc: "Choisissez un objet à obtenir : maîtrise requise, quêtes à faire, puis chaque schéma avec ses matériaux. La progression suit chaque synchronisation de l'inventaire.",
  },
];

export function render(el, args = []) {
  const tab = TABS.find((t) => t.key && t.key === args[0]) || TABS[0];
  const rest = tab.key ? args.slice(1) : args;
  el.innerHTML = `
    <div class="page-head">
      <div><h1>Missions</h1><p>${tab.desc}</p></div>
      ${tab.overlay ? '<div class="row"><a class="btn" href="#/overlays">Overlays</a></div>' : ''}
    </div>
    <div class="tabs" id="ms-tabs">${TABS.map((t) => `<button data-go="#/missions${t.key ? '/' + t.key : ''}" class="${t === tab ? 'active' : ''}">${t.label}</button>`).join('')}</div>
    <div id="ms-body"></div>`;
  el.querySelector('#ms-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-go]');
    if (b) location.hash = b.dataset.go;
  });
  tab.view.render(el.querySelector('#ms-body'), rest);
}
