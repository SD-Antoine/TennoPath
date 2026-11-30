// Signature Authenticode des exécutables avec signtool, si un certificat est configuré.
//
// Variables d'environnement :
//   WIN_SIGN_SHA1       empreinte (SHA-1) du certificat de signature installé dans Windows
//                       (certificat Certum « Open Source Code Signing » via SimplySign Desktop,
//                       clé USB, etc.). Sans elle, rien n'est signé : build de test.
//   WIN_SIGNTOOL        chemin de signtool.exe (sinon : Windows SDK, puis cache d'electron-builder)
//   WIN_SIGN_TIMESTAMP  serveur d'horodatage RFC 3161 (défaut : DigiCert)
//
// Utilisé par electron-builder (win.signtoolOptions.sign dans package.json) pour l'application,
// l'installeur et le désinstalleur, et par scripts/compile-native.mjs pour les programmes C#.
// Avec SignPath (signature gratuite pour l'open source), la signature est faite par leur service
// à partir du build GitHub Actions : voir .github/workflows/release.yml.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

function findSigntool() {
  if (process.env.WIN_SIGNTOOL && fs.existsSync(process.env.WIN_SIGNTOOL)) return process.env.WIN_SIGNTOOL;
  const roots = [];
  const pf86 = process.env['ProgramFiles(x86)'];
  if (pf86) roots.push(path.join(pf86, 'Windows Kits', '10', 'bin'));
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    const versions = fs.readdirSync(root).filter((d) => /^10\./.test(d)).sort().reverse();
    for (const v of versions) {
      const f = path.join(root, v, 'x64', 'signtool.exe');
      if (fs.existsSync(f)) return f;
    }
  }
  const cache = process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'electron-builder', 'Cache', 'winCodeSign');
  if (cache && fs.existsSync(cache)) {
    for (const d of fs.readdirSync(cache)) {
      const f = path.join(cache, d, 'windows-10', 'x64', 'signtool.exe');
      if (fs.existsSync(f)) return f;
    }
  }
  return null;
}

function signFile(file, description = 'TennoPath') {
  const sha1 = (process.env.WIN_SIGN_SHA1 || '').replace(/\s+/g, '');
  if (!sha1) return false;
  const tool = findSigntool();
  if (!tool) throw new Error('signtool.exe introuvable : installez le Windows SDK ou définissez WIN_SIGNTOOL.');
  const ts = process.env.WIN_SIGN_TIMESTAMP || 'http://timestamp.digicert.com';
  execFileSync(tool, ['sign', '/sha1', sha1, '/fd', 'sha256', '/tr', ts, '/td', 'sha256', '/d', description, file], { stdio: 'inherit' });
  return true;
}

// Point d'entrée appelé par electron-builder pour chaque fichier à signer.
module.exports = async function sign(configuration) {
  if (!process.env.WIN_SIGN_SHA1) {
    console.log(`  • signature ignorée (WIN_SIGN_SHA1 non défini) : ${path.basename(configuration.path)}`);
    return;
  }
  signFile(configuration.path);
};
module.exports.signFile = signFile;
