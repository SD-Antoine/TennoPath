// Analyse des descriptions de mods (texte des données WFCD) vers des effets chiffrés.
// Un effet = { k: clé, v: valeur (fraction, 0.9 = +90 %), c?: condition }.
// Les libellés inconnus ne produisent aucun effet (affichés mais non simulés).

const DT = {
  FIRE: 'Heat', FREEZE: 'Cold', ELECTRICITY: 'Electricity', POISON: 'Toxin', IMPACT: 'Impact',
  PUNCTURE: 'Puncture', SLASH: 'Slash', EXPLOSION: 'Blast', RADIATION: 'Radiation', GAS: 'Gas',
  MAGNETIC: 'Magnetic', VIRAL: 'Viral', CORROSIVE: 'Corrosive', RADIANT: 'Void', SENTIENT: 'Tau',
};

export const DT_FR = {
  FIRE: 'Feu', FREEZE: 'Froid', ELECTRICITY: 'Électrique', POISON: 'Poison', IMPACT: 'Impact',
  PUNCTURE: 'Perforation', SLASH: 'Tranchant', EXPLOSION: 'Explosion', RADIATION: 'Radiation', GAS: 'Gaz',
  MAGNETIC: 'Magnétique', VIRAL: 'Viral', CORROSIVE: 'Corrosif', RADIANT: 'Néant', SENTIENT: 'Tau',
};

// Nettoie une ligne de stat. Une balise collée à un mot ("<DT_FIRE_COLOR>Feu") est remplacée par
// ce mot ; une balise isolée ("apply <DT_SLASH_COLOR> on") par le nom de l'élément (names).
export function cleanStat(s, names = DT) {
  return String(s)
    .replace(/\\n|\r?\n/g, ' ')
    .replace(/<DT_([A-Z]+?)(?:_COLOR)?>([A-Za-zÀ-ÿ]*)/g, (m, t, w) => w || names[t] || DT[t] || t)
    .replace(/<[^>]+>/g, '')
    .replace(/\|[A-Z0-9_]+\|/g, 'X') // valeurs variables du jeu (ex. |DURATION|)
    .replace(/\s+/g, ' ')
    .trim();
}

const LABELS = {
  'damage': 'dmg', 'melee damage': 'dmg', 'base damage': 'dmg', 'direct damage': 'dmg',
  'critical chance': 'cc', 'critical damage': 'cd', 'critical multiplier': 'cd',
  'status chance': 'sc', 'status duration': 'sd',
  'multishot': 'ms', 'fire rate': 'fr', 'attack speed': 'fr', 'reload speed': 'rl',
  'magazine capacity': 'mag', 'magazine': 'mag',
  'impact': 'impact', 'puncture': 'puncture', 'slash': 'slash',
  'heat': 'heat', 'cold': 'cold', 'electricity': 'electricity', 'toxin': 'toxin',
  'blast': 'blast', 'radiation': 'radiation', 'gas': 'gas', 'magnetic': 'magnetic',
  'viral': 'viral', 'corrosive': 'corrosive',
  'damage to grineer': 'fac_grineer', 'damage to corpus': 'fac_corpus',
  'damage to infested': 'fac_infested', 'damage to corrupted': 'fac_orokin',
  'damage to orokin': 'fac_orokin', 'damage to the murmur': 'fac_murmur',
  'damage to murmur': 'fac_murmur', 'damage to sentients': 'fac_sentient',
  'damage to sentient': 'fac_sentient', 'damage to narmer': 'fac_narmer',
  'ability strength': 'str', 'ability duration': 'dur', 'ability range': 'rng',
  'ability efficiency': 'eff',
  'health': 'hp', 'max health': 'hp', 'shield capacity': 'sh', 'shield': 'sh', 'shields': 'sh',
  'armor': 'ar', 'energy max': 'en', 'max energy': 'en', 'sprint speed': 'spd', 'shield recharge': 'shr',
  'casting speed': 'cast', 'combo duration': 'combodur',
};

function detectCond(s) {
  if (/(stacks with|per) combo multiplier/i.test(s)) return { t: 'combo' };
  const isKill = /^on [^:]*kill/i.test(s);
  const stacks = (s.match(/stacks up to (\d+)x/i) || [])[1];
  if (/per status type/i.test(s)) {
    return isKill ? { t: 'killPerStatus', n: stacks ? +stacks : 1 } : { t: 'perStatus' };
  }
  if (isKill) {
    if (/^on melee kill/i.test(s)) return { t: 'other' };
    return { t: 'kill', n: stacks ? +stacks : 1 };
  }
  if (/headshot|weak point/i.test(s)) return { t: 'headshot' };
  if (/aiming|while aim|when aim/i.test(s)) return { t: 'aim' };
  if (/^(on |when |while |after |during |upon |if |every |for each )/i.test(s)
    || / (when|while|after|during) /i.test(s)
    || / on (critical|slide|heavy|status|reload|ability|block|parry)/i.test(s)
    || / for \d+(\.\d+)?s/i.test(s)) {
    return { t: 'other' };
  }
  return null;
}

function stripLabel(label) {
  return label
    .replace(/\(.*?\)/g, '')
    .replace(/ (for|when|while|stacks|per|on|after|during|to allies|in|if)\b.*$/i, (m) => {
      // garde "Damage to Grineer"
      return /^ to /i.test(m) ? m : '';
    })
    .replace(/[.,;:]+$/g, '')
    .trim()
    .toLowerCase();
}

// Analyse une ligne de stat ; renvoie une liste d'effets.
export function parseStatLine(raw) {
  const s = cleanStat(raw);
  const out = [];
  const cond = detectCond(s);
  // Retire un préfixe "On Kill:" etc.
  const body = s.replace(/^[^:]{0,40}:\s*/, (m) => (/^(on|when|while|after|upon|during)/i.test(m) ? '' : m));

  let m = body.match(/^enemies lose (-?\d+(?:\.\d+)?)% armor/i);
  if (m) return [{ k: 'aura_armor', v: Math.abs(+m[1]) / 100 }];

  m = body.match(/^\+?(\d+(?:\.\d+)?)% chance to apply slash on critical/i);
  if (m) return [{ k: 'hunter', v: +m[1] / 100 }];

  // Auras qui modifient la puissance (Power Donation, Growing Power)
  m = s.match(/you lose (\d+(?:\.\d+)?)% ability strength/i);
  if (m) return [{ k: 'str', v: -m[1] / 100 }];
  m = s.match(/increases personal ability strength by (\d+(?:\.\d+)?)%/i);
  if (m) return [{ k: 'str', v: +m[1] / 100 }];

  // Plusieurs valeurs dans la même ligne : "+60% Toxin and +60% Status Chance"
  const parts = body.split(/,\s*(?=[+-x]?\d)|\s+and\s+(?=[+-]?\d)/i);
  for (const part of parts) {
    let mm = part.match(/^([+-]?\d+(?:\.\d+)?)%\s+(.+)$/);
    let val = null;
    let label = null;
    if (mm) {
      val = +mm[1] / 100;
      label = mm[2];
    } else {
      mm = part.match(/^x(\d+(?:\.\d+)?)\s+(.+)$/i);
      if (mm) {
        val = +mm[1] - 1;
        label = mm[2];
      }
    }
    if (val == null) continue;
    let key = LABELS[stripLabel(label)];
    if (!key) continue;
    if (key === 'str' && /4th ability/i.test(part)) key = 'str4';
    const e = { k: key, v: val };
    if (cond) e.c = cond;
    out.push(e);
  }
  return out;
}

export function parseModStats(stats) {
  const fx = [];
  for (const line of stats || []) fx.push(...parseStatLine(line));
  return fx;
}
