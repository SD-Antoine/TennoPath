// Petits programmes Windows compilés avec l'application (scripts/compile-native.mjs) et signés
// avec elle : lecteur du jeton de session, overlays, lecture de l'écran des reliques. Sans eux
// (lancement depuis les sources), les mêmes codes C# sont compilés à la volée (PowerShell ou
// compilateur de .NET Framework fourni avec Windows).
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { ROOT, DATA_DIR } from './util.js';

export const NATIVE_DIR = path.join(ROOT, 'server', 'native');
export const NATIVE_BIN = path.join(NATIVE_DIR, 'bin');

export function nativeExe(name) {
  const f = path.join(NATIVE_BIN, name + '.exe');
  return fs.existsSync(f) ? f : null;
}

const WINDIR = process.env.WINDIR || process.env.SystemRoot || 'C:\\Windows';
export const CSC = path.join(WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
const FW = path.dirname(CSC);
const WINMD = path.join(WINDIR, 'System32', 'WinMetadata');

// Options de compilation de chaque programme (reprises par scripts/compile-native.mjs).
export const NATIVE_TARGETS = {
  WfRelicScan: {
    src: path.join(NATIVE_DIR, 'WfRelicScan.cs'),
    args: [
      '/target:exe', '/platform:anycpu', '/unsafe',
      '/r:' + path.join(FW, 'System.Drawing.dll'),
      '/r:' + path.join(FW, 'System.Runtime.dll'),
      '/r:' + path.join(FW, 'System.Runtime.WindowsRuntime.dll'),
      ...['Foundation', 'Media', 'Graphics', 'Globalization'].map((n) => '/r:' + path.join(WINMD, `Windows.${n}.winmd`)),
    ],
  },
};

// Programme compilé avec l'application, sinon compilé une fois dans le dossier des données.
const building = new Map();
export function ensureNative(name) {
  const exe = nativeExe(name);
  if (exe) return Promise.resolve(exe);
  const t = NATIVE_TARGETS[name];
  if (!t) return Promise.reject(new Error('programme inconnu : ' + name));
  const out = path.join(DATA_DIR, 'native', name + '.exe');
  try {
    if (fs.statSync(out).mtimeMs >= fs.statSync(t.src).mtimeMs) return Promise.resolve(out);
  } catch {}
  if (building.has(name)) return building.get(name);
  const p = new Promise((resolve, reject) => {
    if (!fs.existsSync(CSC)) return reject(new Error('Compilateur C# de .NET Framework 4 introuvable.'));
    fs.mkdirSync(path.dirname(out), { recursive: true });
    execFile(CSC, ['/nologo', '/optimize+', '/utf8output', ...t.args, '/out:' + out, t.src], { windowsHide: true, timeout: 60000 }, (err, stdout) => {
      if (err) reject(new Error('compilation de ' + name + ' impossible : ' + (String(stdout).split(/\r?\n/).find((l) => /error/i.test(l)) || err.message).trim().slice(0, 300)));
      else resolve(out);
    });
  }).finally(() => building.delete(name));
  building.set(name, p);
  return p;
}
