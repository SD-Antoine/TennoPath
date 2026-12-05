// Compile les programmes C# de l'application (lecteur du jeton de session, overlays, lecture de
// l'écran des reliques) avec le
// compilateur de .NET Framework fourni avec Windows, puis les signe si un certificat est configuré
// (voir scripts/sign.cjs). Résultat : server/native/bin/*.exe, inclus dans l'application installée.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { NATIVE_TARGETS } from '../server/native.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { signFile } = require('./sign.cjs');

const WINDIR = process.env.WINDIR || process.env.SystemRoot || 'C:\\Windows';
const CSC = path.join(WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
if (!fs.existsSync(CSC)) {
  console.error('Compilateur C# introuvable (' + CSC + ') : .NET Framework 4 est requis.');
  process.exit(1);
}

const BIN = path.join(ROOT, 'server', 'native', 'bin');
fs.mkdirSync(BIN, { recursive: true });
const ICON = path.join(ROOT, 'electron', 'assets', 'icon.ico');
const icon = fs.existsSync(ICON) ? ['/win32icon:' + ICON] : [];

// Métadonnées communes (nom du produit, version, éditeur) tirées de package.json, pour que tous les
// .exe signés portent le même produit et la même version que l'application (exigé par SignPath).
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const product = PKG.productName || PKG.name;
const version = String(PKG.version).replace(/[^0-9.]/g, '');
const version4 = (version.split('.').concat(['0', '0', '0', '0']).slice(0, 4)).join('.');
const company = PKG.author?.name || PKG.author || '';
const q = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
const INFO = path.join(BIN, 'AssemblyInfo.g.cs');
fs.writeFileSync(INFO, [
  `[assembly: System.Reflection.AssemblyProduct(${q(product)})]`,
  `[assembly: System.Reflection.AssemblyVersion(${q(version4)})]`,
  `[assembly: System.Reflection.AssemblyFileVersion(${q(version4)})]`,
  `[assembly: System.Reflection.AssemblyInformationalVersion(${q(PKG.version)})]`,
  `[assembly: System.Reflection.AssemblyCompany(${q(company)})]`,
  `[assembly: System.Reflection.AssemblyCopyright(${q(`Copyright (c) ${new Date().getFullYear()} ${company}`)})]`,
  '',
].join('\n'));

const TARGETS = [
  { out: 'WfTokenScan.exe', src: 'server/native/WfTokenScan.cs', args: ['/target:exe', '/platform:x64'], desc: 'TennoPath - lecture du jeton de session' },
  { out: 'WfOverlay.exe', src: 'server/overlay/WfOverlay.cs', args: ['/target:winexe', '/platform:anycpu', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', ...icon], desc: 'TennoPath - overlays en jeu' },
  { out: 'WfRelicScan.exe', src: path.relative(ROOT, NATIVE_TARGETS.WfRelicScan.src), args: NATIVE_TARGETS.WfRelicScan.args, desc: "TennoPath - lecture de l'écran des reliques" },
];

for (const t of TARGETS) {
  const out = path.join(BIN, t.out);
  execFileSync(CSC, ['/nologo', '/optimize+', '/utf8output', ...t.args, '/out:' + out, path.join(ROOT, t.src), INFO], { stdio: 'inherit' });
  const signed = signFile(out, t.desc);
  console.log(`  • ${t.out} compilé${signed ? ' et signé' : ' (non signé : WIN_SIGN_SHA1 non défini)'}`);
}
