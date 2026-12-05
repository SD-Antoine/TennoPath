// Chiffrement local d'un secret (clé de session warframe.market) avec la protection des données
// de Windows (DPAPI, portée « utilisateur actuel ») : seul ce compte Windows, sur ce PC, peut le
// relire. Le secret passe par l'entrée standard de PowerShell, jamais par la ligne de commande.
import { spawn } from 'node:child_process';

const ENTROPY = 'TennoPath-wfm';

function runPs(script, input) {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') return reject(new Error('Chiffrement disponible sous Windows uniquement.'));
    const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    ps.stdout.on('data', (d) => (out += d));
    ps.stderr.on('data', (d) => (err += d));
    ps.on('error', reject);
    ps.on('close', (code) => (code === 0 ? resolve(out.trim()) : reject(new Error((err.trim().split(/\r?\n/)[0] || `code ${code}`).slice(0, 200)))));
    ps.stdin.end(input);
  });
}

const PS = (op) => `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$in = [Console]::In.ReadToEnd().Trim()
$e = [Text.Encoding]::UTF8.GetBytes('${ENTROPY}')
$b = [Convert]::FromBase64String($in)
$r = [Security.Cryptography.ProtectedData]::${op}($b, $e, 'CurrentUser')
[Console]::Out.Write([Convert]::ToBase64String($r))`;

export async function protect(text) {
  return 'd:' + (await runPs(PS('Protect'), Buffer.from(String(text), 'utf8').toString('base64')));
}

export async function unprotect(blob) {
  const s = String(blob || '');
  if (!s.startsWith('d:')) throw new Error('Format de secret inconnu');
  return Buffer.from(await runPs(PS('Unprotect'), s.slice(2)), 'base64').toString('utf8');
}
