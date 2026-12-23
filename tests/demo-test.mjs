// Vergleicht den Demo-Server (web/demo.js) mit der Referenz der Schnittstelle (tests/golden/api.json).
//
// Die Oberflächentests laufen gegen den Demo-Server. Nähme er etwas an, das das echte Backend ablehnt, oder fehlte in
// seinen Antworten ein Feld, blieben Fehler der Oberfläche unentdeckt. Deshalb schickt dieser Test ihm die Anfragen aus
// der Referenz: Fehler müssen Status, Code und Werte gleich haben, Antworten dieselben Felder.
// Läuft ohne Server auf jedem System.
//
//   node tests/demo-test.mjs

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const golden = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'golden', 'api.json'), 'utf8'));

// Ordner der Referenz -> Ordner der Demo. Reihenfolge zählt: das Genauere zuerst.
const FOLDERS = [
  ['<TMP>\\scan\\Alpha', 'D:\\Projekte\\Kunden-Website'],
  ['<TMP>\\scan\\alpha', 'd:\\projekte\\kunden-website'],
  ['<TMP>\\scan\\Beta', 'D:\\Projekte\\Haushaltsbuch'],
  ['<TMP>\\scan2\\Alt', 'D:\\Projekte\\Blog-Entwurf'],
  ['<TMP>\\scan', 'D:\\Projekte'],
  ['<TMP>\\SCAN', 'D:\\PROJEKTE'],
  ['<TMP>', 'F:\\Anderswo'],
];
const NAMES = { Alt: 'Blog-Entwurf' };       // Name des Projekts mit alten Angaben

// Was die Referenz in früheren Schritten eingerichtet hat, hier je Fall vorher
const EXT = 'F:\\Anderswo\\extern\\Extern';
const EXT2 = 'F:\\Anderswo\\extern\\Extern2';
const BEFORE = {
  'fehler anlegen: gibt es schon': [['POST', '/api/projects', { name: 'Neu 1' }]],
  'fehler manuell: schon da': [['POST', '/api/manual', { path: EXT }]],
  'fehler pfad ändern: derselbe': [['POST', '/api/manual', { path: EXT2 }]],
  'fehler pfad ändern: Ziel schon da': [['POST', '/api/manual', { path: EXT2 }]],
  'fehler löschen: manuelles Projekt': [['POST', '/api/manual', { path: EXT2 }]],
  'fehler löschen: enthält einen Scan-Ordner': [['PUT', '/api/settings/scanroots', { scanRoots: ['D:\\Projekte', 'D:\\Projekte\\Kunden-Website\\innen'] }]],
  'fehler anlegen: kein Scan-Ordner': [['PUT', '/api/settings/scanroots', { scanRoots: [] }]],
  'fehler öffnen: kein Startziel': [['PUT', '/api/project', { id: 'D:\\Projekte\\Kunden-Website', start: null }]],
  'pfad ändern': [['POST', '/api/manual', { path: EXT }]],
  entfernen: [['POST', '/api/manual', { path: EXT2 }]],
  'speichern: Kategorie (andere Schreibweise)': [['PUT', '/api/settings/categories', { categories: [{ name: 'Arbeit', color: '#e0a84f' }] }]],
};

// Diese Fälle kann die Demo nicht kennen
const SKIP = [
  [/^fehler: (Methode|Content-Type|fremde Herkunft|kein JSON|kein Objekt)$/, 'nur über HTTP'],
  [/^statisch/, 'nur über HTTP'],
  [/import/i, 'die Demo importiert nichts'],
  [/^fehler (manuell|scan-ordner): fehlt$/, 'die Demo hat keine Festplatte'],
  [/^start: (Datei mit Schrägstrich|Datei|absoluter Pfad im Projekt)$/, 'hängt an den Dateien des Testordners'],
  [/Datendatei|^sicherung|^tägliche Sicherung|^wieder lesbar/, 'die Demo speichert keine Datei'],
];

function translate(value) {
  if (typeof value === 'string') {
    if (NAMES[value]) return NAMES[value];
    for (const [from, to] of FOLDERS) value = value.replaceAll(from, to).replaceAll(encodeURIComponent(from), encodeURIComponent(to));
    return value;
  }
  if (Array.isArray(value)) return value.map(translate);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [translate(k), translate(v)]));
  return value;
}

/** Nur der Aufbau: Felder und Art der Werte. `null` passt zu allem, von Listen zählt der erste Eintrag. */
function missingFields(want, got, where = '') {
  if (want === null || got === null) return [];
  if (Array.isArray(want) !== Array.isArray(got) || typeof want !== typeof got) return [`${where || 'Antwort'}: andere Art`];
  if (Array.isArray(want)) return want.length && got.length ? missingFields(want[0], got[0], `${where}[0]`) : [];
  if (typeof want !== 'object') return [];
  // Sicherung: Projekte stehen unter ihrem Pfad, da zählt ein Beispiel
  if (where.endsWith('.projects')) return missingFields(Object.values(want), Object.values(got), where);
  return Object.keys(want).flatMap((k) => (k in got ? missingFields(want[k], got[k], `${where}.${k}`) : [`${where}.${k} fehlt`]));
}

const context = {
  window: {},
  document: { documentElement: { dataset: { platform: 'win' } } },
  navigator: {},
  location: { search: '?demo', hostname: 'localhost' },
  setTimeout: (fn) => { queueMicrotask(fn); },        // ohne die künstliche Wartezeit
  URL,
  URLSearchParams,
};
vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'web', 'demo.js'), 'utf8'), context, { filename: 'web/demo.js' });

let failed = 0;
let compared = 0;
const skipped = new Map();
for (const { name, request, response } of golden) {
  const skip = SKIP.find(([pattern]) => pattern.test(name));
  if (skip) { skipped.set(skip[1], (skipped.get(skip[1]) || 0) + 1); continue; }
  compared++;
  const demo = context.window.DashboardDemo.create('de');
  const problems = [];
  try {
    for (const [method, url, body] of BEFORE[name] || []) await demo.handle(method, url, body);
    let got;
    try {
      // Umweg über JSON: Der Demo-Server läuft in einer eigenen Umgebung mit eigenen Grundtypen
      got = { status: 200, body: JSON.parse(JSON.stringify(await demo.handle(request.method, translate(request.path), translate(request.body ?? null)))) };
    } catch (e) {
      if (!e.code) throw e;
      got = { status: e.status, body: { code: e.code, params: JSON.parse(JSON.stringify(e.params)) } };
    }
    if (response.status < 400) {
      if (got.status !== 200) problems.push(`abgelehnt mit ${got.body.code}`);
      else problems.push(...missingFields(response.body, got.body));
    } else {
      const want = { status: response.status, code: response.body.code, params: translate(response.body.params || {}) };
      const have = { status: got.status, code: got.body.code, params: got.body.params };
      if (JSON.stringify(want) !== JSON.stringify(have)) problems.push(`erwartet ${JSON.stringify(want)}\n        bekommen ${JSON.stringify(have)}`);
    }
  } catch (e) {
    problems.push(`Ausnahme: ${e.stack || e}`);
  }
  if (problems.length) { failed++; console.log(`FEHLER  ${name}\n        ${problems.join('\n        ')}`); }
}
for (const name of Object.keys(BEFORE)) {
  if (!golden.some((g) => g.name === name)) { failed++; console.log(`FEHLT   ${name} steht nicht mehr in der Referenz`); }
}
console.log(`\n${compared - failed} von ${compared} Fällen passen zur Referenz.`);
for (const [why, n] of skipped) console.log(`Ausgelassen: ${n} (${why})`);
process.exit(failed ? 1 : 0);
