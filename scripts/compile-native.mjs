// Compile les programmes C# de l'application (lecteur du jeton de session, overlays) avec le
// compilateur de .NET Framework fourni avec Windows, puis les signe si un certificat est configuré
// (voir scripts/sign.cjs). Résultat : server/native/bin/*.exe, inclus dans l'application installée.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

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

const TARGETS = [
  { out: 'WfTokenScan.exe', src: 'server/native/WfTokenScan.cs', args: ['/target:exe', '/platform:x64'], desc: 'TennoPath - lecture du jeton de session' },
  { out: 'WfOverlay.exe', src: 'server/overlay/WfOverlay.cs', args: ['/target:winexe', '/platform:anycpu', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', ...icon], desc: 'TennoPath - overlays en jeu' },
];

for (const t of TARGETS) {
  const out = path.join(BIN, t.out);
  execFileSync(CSC, ['/nologo', '/optimize+', '/utf8output', ...t.args, '/out:' + out, path.join(ROOT, t.src)], { stdio: 'inherit' });
  const signed = signFile(out, t.desc);
  console.log(`  • ${t.out} compilé${signed ? ' et signé' : ' (non signé : WIN_SIGN_SHA1 non défini)'}`);
}
