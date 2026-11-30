// Petits programmes Windows compilés avec l'application (scripts/compile-native.mjs) et signés
// avec elle : lecteur du jeton de session et overlays. Sans eux (lancement depuis les sources),
// les mêmes codes C# sont compilés à la volée par PowerShell.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './util.js';

export const NATIVE_DIR = path.join(ROOT, 'server', 'native');
export const NATIVE_BIN = path.join(NATIVE_DIR, 'bin');

export function nativeExe(name) {
  const f = path.join(NATIVE_BIN, name + '.exe');
  return fs.existsSync(f) ? f : null;
}
