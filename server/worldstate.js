// État du monde public de Warframe : le fichier que lit le jeu lui-même
// (api.warframe.com/cdn/worldState.php). Marchands (Baro Ki'Teer, Varzia), offre du jour de Darvo,
// sortie, chasse à l'Archonte, défis de Nightwave, Circuit, Archimedea et boosters d'événement.
// Lecture seule et sans compte : aucune donnée du joueur n'est envoyée.
import { fetchWithTimeout, UA } from './util.js';

const URL = 'https://api.warframe.com/cdn/worldState.php';
const TTL = 5 * 60 * 1000;
const state = { at: 0, data: null, error: null, pending: null };

// Dates du fichier : { $date: { $numberLong: "…" } } (millisecondes).
const ms = (x) => {
  const v = Number(x?.$date?.$numberLong ?? x?.$date ?? x);
  return Number.isFinite(v) && v > 0 ? v : null;
};
const oid = (x) => x?.$oid || (typeof x === 'string' ? x : null);
// Les objets en vente sont désignés par leur entrée de boutique (« /Lotus/StoreItems/… »).
const uidOf = (x) => String(x || '').replace('/Lotus/StoreItems/', '/Lotus/');
const first = (a) => (Array.isArray(a) && a.length ? a[0] : null);

function parse(raw) {
  const sortie = first(raw.Sorties);
  const lite = first(raw.LiteSorties);
  const baro = first(raw.VoidTraders);
  const pv = first(raw.PrimeVaultTraders);
  const deal = first(raw.DailyDeals);
  const si = raw.SeasonInfo || null;
  const circuit = first(raw.EndlessXpSchedule);
  const offer = (m) => ({ uid: uidOf(m.ItemType), price: m.PrimePrice ?? null, regal: m.RegularPrice ?? null });
  return {
    time: raw.Time ? raw.Time * 1000 : Date.now(),
    // Boosters d'événement (week-ends de ressources ou d'affinité doublées…)
    boosts: (raw.GlobalUpgrades || []).map((g) => ({
      type: g.UpgradeType, op: g.OperationType, value: Number(g.Value) || 0,
      start: ms(g.Activation), end: ms(g.ExpiryDate), tag: g.LocalizeTag || null,
    })),
    sortie: sortie && {
      id: oid(sortie._id), start: ms(sortie.Activation), end: ms(sortie.Expiry), boss: sortie.Boss || null,
      missions: (sortie.Variants || []).map((v) => ({ node: v.node, type: v.missionType, modifier: v.modifierType })),
    },
    archon: lite && {
      id: oid(lite._id), start: ms(lite.Activation), end: ms(lite.Expiry), boss: lite.Boss || null,
      missions: (lite.Missions || []).map((v) => ({ node: v.node, type: v.missionType })),
    },
    // Baro Ki'Teer : prix en ducats (PrimePrice) et en crédits (RegularPrice), seulement quand il est là.
    baro: baro && {
      start: ms(baro.Activation), end: ms(baro.Expiry), node: baro.Node || null,
      items: (baro.Manifest || []).map((m) => ({ uid: uidOf(m.ItemType), ducats: m.PrimePrice ?? null, credits: m.RegularPrice ?? null })),
    },
    // Varzia (Prime Resurgence) : prix en Aya (PrimePrice) ; ScheduleInfo donne les rotations passées
    // et à venir (objet vedette et fin de chaque rotation).
    varzia: pv && {
      start: ms(pv.Activation), end: ms(pv.Expiry), node: pv.Node || null,
      items: (pv.Manifest || []).map(offer),
      evergreen: (pv.EvergreenManifest || []).map(offer),
      schedule: (pv.ScheduleInfo || []).map((s) => ({ end: ms(s.Expiry), hiddenUntil: ms(s.PreviewHiddenUntil), featured: uidOf(s.FeaturedItem) })),
    },
    darvo: deal && {
      uid: uidOf(deal.StoreItem), start: ms(deal.Activation), end: ms(deal.Expiry), discount: deal.Discount ?? null,
      price: deal.SalePrice ?? null, original: deal.OriginalPrice ?? null, total: deal.AmountTotal ?? null, sold: deal.AmountSold ?? null,
    },
    nightwave: si && {
      season: si.Season ?? null, phase: si.Phase ?? null, start: ms(si.Activation), end: ms(si.Expiry), tag: si.AffiliationTag || null,
      challenges: (si.ActiveChallenges || []).map((c) => ({ id: oid(c._id), daily: !!c.Daily, start: ms(c.Activation), end: ms(c.Expiry), uid: c.Challenge })),
    },
    // Circuit de Duviri : warframes (EXC_NORMAL) et armes Incarnon (EXC_HARD) de la semaine.
    circuit: circuit && {
      start: ms(circuit.Activation), end: ms(circuit.Expiry),
      choices: Object.fromEntries((circuit.CategoryChoices || []).map((c) => [c.Category, c.Choices || []])),
    },
    // Archimedea : profonde (CT_LAB) et temporelle (CT_HEX), renouvelées chaque semaine.
    archimedea: (raw.Conquests || []).map((c) => ({ type: c.Type, start: ms(c.Activation), end: ms(c.Expiry) })),
  };
}

async function refresh() {
  try {
    const r = await fetchWithTimeout(URL, { headers: { 'User-Agent': UA, Accept: 'application/json' } }, 20000);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    state.data = parse(await r.json());
    state.at = Date.now();
    state.error = null;
  } catch (e) {
    state.error = e.message;
    if (!state.data) throw e;
  } finally {
    state.pending = null;
  }
  return state.data;
}

const withMeta = () => state.data && { ...state.data, fetchedAt: state.at, stale: Date.now() - state.at >= TTL, error: state.error };

// État du monde (rafraîchi toutes les 5 minutes au plus) ; le dernier connu si le site ne répond pas.
export async function getWorldState(force = false) {
  if (force || !state.data || Date.now() - state.at >= TTL) {
    try {
      await (state.pending ||= refresh());
    } catch (e) {
      if (!state.data) throw e;
    }
  }
  return withMeta();
}

// Version immédiate pour les overlays : dernier état connu, rafraîchi en arrière-plan s'il est vieux.
export function worldStateNow() {
  if (!state.pending && Date.now() - state.at >= TTL) {
    state.pending = refresh();
    state.pending.catch(() => {});
  }
  return withMeta();
}
