// Lecture des modules de données Lua du wiki officiel (« return { ... } ») : tables, chaînes,
// nombres, booléens et commentaires. Pas d'expressions : ces modules ne contiennent que des valeurs.
export function parseLuaData(src) {
  const s = String(src).replace(/\r\n/g, '\n');
  let i = 0;
  const fail = (msg) => {
    throw new Error(`module Lua illisible (${msg}, position ${i})`);
  };
  const longBracket = () => {
    const m = /^\[(=*)\[/.exec(s.slice(i, i + 20));
    if (!m) return null;
    const close = ']' + m[1] + ']';
    const start = i + m[0].length;
    const end = s.indexOf(close, start);
    if (end < 0) fail('chaîne longue non fermée');
    i = end + close.length;
    return s.slice(start, end).replace(/^\n/, '');
  };
  const ws = () => {
    for (;;) {
      while (i < s.length && /\s/.test(s[i])) i++;
      if (s.startsWith('--', i)) {
        i += 2;
        if (s[i] === '[' && longBracket() != null) continue;
        const e = s.indexOf('\n', i);
        i = e < 0 ? s.length : e + 1;
        continue;
      }
      break;
    }
  };
  const ESC = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', f: '\f', v: '\v', '\\': '\\', '"': '"', "'": "'", '\n': '\n' };
  const str = () => {
    const q = s[i++];
    let out = '';
    while (i < s.length && s[i] !== q) {
      if (s[i] === '\\') {
        const n = s[i + 1];
        if (/\d/.test(n)) {
          const d = /^\d{1,3}/.exec(s.slice(i + 1, i + 4))[0];
          out += String.fromCharCode(+d);
          i += 1 + d.length;
          continue;
        }
        out += ESC[n] ?? n;
        i += 2;
      } else out += s[i++];
    }
    if (s[i] !== q) fail('chaîne non fermée');
    i++;
    return out;
  };
  const value = () => {
    ws();
    const c = s[i];
    if (c === '{') return table();
    if (c === '"' || c === "'") return str();
    if (c === '[') {
      const lb = longBracket();
      if (lb != null) return lb;
    }
    const num = /^-?\s*(?:0x[0-9a-f]+|(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)/i.exec(s.slice(i, i + 48));
    if (num) {
      i += num[0].length;
      return Number(num[0].replace(/\s+/g, ''));
    }
    const w = /^[A-Za-z_]\w*/.exec(s.slice(i, i + 64));
    if (w) {
      i += w[0].length;
      if (w[0] === 'true') return true;
      if (w[0] === 'false') return false;
      if (w[0] === 'nil') return null;
      return w[0];
    }
    fail('valeur inattendue');
  };
  const table = () => {
    i++; // {
    const arr = [];
    const obj = {};
    let keyed = false;
    for (;;) {
      ws();
      if (i >= s.length) fail('table non fermée');
      if (s[i] === '}') {
        i++;
        break;
      }
      let key;
      if (s[i] === '[' && s[i + 1] !== '[' && s[i + 1] !== '=') {
        i++;
        key = value();
        ws();
        if (s[i] !== ']') fail('] attendu');
        i++;
        ws();
        if (s[i] !== '=') fail('= attendu');
        i++;
      } else {
        const k = /^([A-Za-z_]\w*)\s*=(?!=)/.exec(s.slice(i, i + 96));
        if (k) {
          key = k[1];
          i += k[0].length;
        }
      }
      const v = value();
      if (key === undefined) arr.push(v);
      else {
        obj[key] = v;
        keyed = true;
      }
      ws();
      if (s[i] === ',' || s[i] === ';') i++;
    }
    if (!keyed) return arr;
    arr.forEach((v, k) => {
      obj[k + 1] = v;
    });
    return obj;
  };
  ws();
  if (s.startsWith('return', i)) i += 6;
  return value();
}
