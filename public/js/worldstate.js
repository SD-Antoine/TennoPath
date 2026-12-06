// État du monde public (marchands, sortie, Nightwave, boosters d'événement…), partagé par les pages.
// Le serveur local le rafraîchit toutes les 5 minutes au plus ; ici, une requête par minute au plus.
import { api } from './api.js';

let cache = { at: 0, p: null };
let last = null;

export function worldState(force = false) {
  if (force || !cache.p || Date.now() - cache.at > 60000) {
    const entry = { at: Date.now(), p: null };
    entry.p = api.worldState(force).then(
      (ws) => (last = ws),
      (e) => {
        if (cache === entry) cache = { at: 0, p: null };
        throw e;
      },
    );
    cache = entry;
  }
  return cache.p;
}

// Dernière valeur reçue, sans attendre (null avant la première réponse).
export const worldStateLast = () => last;
