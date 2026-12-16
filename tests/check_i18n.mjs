// Prüft, ob jeder deutsche Text der Oberfläche eine englische Fassung hat:  node tests/check_i18n.mjs
import { readFileSync, readdirSync } from 'node:fs';
const dir = new URL('../frontend/', import.meta.url);
const texts = new Set();
const add = (s) => { const x = s.replace(/\\'/g, "'").replace(/\\n/g, '\n'); if (/[A-Za-zÄÖÜäöü]{2}/.test(x)) texts.add(x); };
const STR = "'((?:[^'\\\\]|\\\\.)*)'";
for (const f of readdirSync(dir).filter((x) => x.endsWith('.js') && x !== 'lang-en.js')) {
  const s = readFileSync(new URL(f, dir), 'utf8');
  // Aufrufe t(...) samt Klammerinhalt
  for (const m of s.matchAll(/\bt\(/g)) {
    let d = 0, i = m.index + 1;
    for (; i < s.length; i++) { if (s[i] === '(') d++; if (s[i] === ')' && --d === 0) break; }
    // nur das erste Argument (bis zum Komma auf oberster Ebene)
    const arg = s.slice(m.index + 2, i);
    let depth = 0, q = null, end = arg.length;
    for (let j = 0; j < arg.length; j++) {
      const c = arg[j];
      if (q) { if (c === '\\') j++; else if (c === q) q = null; continue; }
      if (c === "'" || c === '`' || c === '"') q = c;
      else if ('([{'.includes(c)) depth++; else if (')]}'.includes(c)) depth--;
      else if (c === ',' && !depth) { end = j; break; }
    }
    // Bei t(bedingung ? 'a' : 'b') beide nehmen, bei t(X[...]) die Tabelle unten
    for (const x of arg.slice(0, end).matchAll(new RegExp(STR, 'g'))) add(x[1]);
  }
  for (const m of s.matchAll(new RegExp(`\\bn\\([^;\\n]*?,\\s*${STR},\\s*${STR}`, 'g'))) { add(m[1]); add(m[2]); }
  // Tabellen, deren Werte erst später durch t() laufen
  for (const m of s.matchAll(/(?:const (?:SHOW|DAYS|SORTS|STATUS|RESULT|PARTS|msg|top) = |tool\(|\[\[')[^;]*;/g)) for (const x of m[0].matchAll(new RegExp(STR, 'g'))) if (/^[A-ZÄÖÜ]/.test(x[1]) && !/^(STL|Ctrl)$/.test(x[1])) add(x[1]);
}
const html = readFileSync(new URL('index.html', dir), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
for (const m of html.matchAll(/>([^<>]+)</g)) if (m[1].trim()) add(m[1].trim());
for (const m of html.matchAll(/(?:title|placeholder|aria-label)="([^"]+)"/g)) add(m[1]);
const { EN } = await import(new URL('lang-en.js', dir));
const same = new Set(['STL', 'Fusion Launcher', 'Status', 'Deutsch', 'English', 'Name', 'Version', 'Slicer', 'Filter', 'Designs', 'Export', 'f3d', 'Tags', 'Material', 'Total', 'Modell']);
const missing = [...texts].filter((x) => !(x in EN) && !same.has(x));
const vars = (s) => [...s.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort().join();
const bad = Object.entries(EN).filter(([a, b]) => vars(a) !== vars(b));
if (process.argv[2] === '--list') console.log(JSON.stringify([...texts], null, 0));
for (const x of missing) console.log(`FEHLT: ${x}`);
for (const [a] of bad) console.log(`PLATZHALTER: ${a}`);
console.log(`${texts.size} Texte, ${missing.length} ohne Übersetzung`);
process.exit(missing.length || bad.length ? 1 : 0);
