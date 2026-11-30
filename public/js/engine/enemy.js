// Mise à l'échelle des ennemis (wiki officiel, Enemy Level Scaling, U31+ / U36).
import { ENEMIES } from './constants.js';

function smooth(q, f1, f2, L = 70, U = 80) {
  const t = Math.max(0, Math.min(1, (q - L) / (U - L)));
  const s = t * t * (3 - 2 * t);
  return f1 + (f2 - f1) * s;
}

const HEALTH = {
  grineer: [0.015, 2.12, 10.7332, 0.72],
  narmer: [0.015, 2.12, 10.7332, 0.72],
  corpus: [0.015, 2.12, 13.4165, 0.55],
  infested: [0.0225, 2.12, 16.0998, 0.72],
  orokin: [0.015, 2.1, 10.7332, 0.685],
  default: [0.015, 2, 10.7332, 0.5],
};
const SHIELD = {
  corpus: [0.02, 1.76, 2, 0.76],
  orokin: [0.02, 1.75, 2, 0.75],
  default: [0.02, 1.75, 1.6, 0.75],
};

function scale(table, faction, q) {
  const [a, p, b, r] = table[faction] || table.default;
  if (q <= 0) return 1;
  return smooth(q, 1 + a * q ** p, 1 + b * q ** r);
}

export function enemyAt(faction, idx, level, steelPath = false) {
  const list = ENEMIES[faction] || ENEMIES.other;
  const e = list[Math.min(idx || 0, list.length - 1)];
  const lvl = Math.max(1, (level || 1) + (steelPath ? 100 : 0));
  const q = lvl - 1;
  const hp = e.hp * scale(HEALTH, faction, q) * (steelPath ? 2.5 : 1);
  const sh = e.sh * scale(SHIELD, faction, q) * (steelPath ? 2.5 : 1);
  const ar = Math.min(2700, e.ar * (q > 0 ? smooth(q, 1 + 0.005 * q ** 1.75, 1 + 0.4 * q ** 0.75) : 1));
  return { name: e.name, level: lvl, hp, sh, ar };
}

// Réduction de dégâts de l'armure ennemie : 90 % × armure / 2700 (plafond 2700).
export function enemyArmorDR(armor) {
  return 0.9 * Math.min(Math.max(armor, 0), 2700) / 2700;
}
