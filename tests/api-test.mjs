// Referenztests für die Server-Schnittstelle (/api/...).
//
// Startet einen eigenen Server mit Testdaten in einem temporären Ordner (die echten Daten in data\
// werden nicht angefasst), spielt alle Fälle aus CASES der Reihe nach durch und vergleicht die Antworten mit
// tests/golden/api.json. Referenz ist die PowerShell-Version (legacy/server.ps1); das Rust-Backend muss
// dieselben Antworten liefern. Läuft nur unter Windows (die Referenz enthält Windows-Pfade).
//
//   node tests/api-test.mjs            vergleichen
//   node tests/api-test.mjs --update   Referenz neu schreiben (nur nach bewusster Änderung!)
//   node tests/api-test.mjs --rust     dasselbe gegen das Rust-Backend (Testserver api-server aus app/core)
//   node tests/api-test.mjs --rust=<Pfad zu api-server.exe>
//
// Für --rust vorher bauen:  cd app && cargo build -p projectdeck-core --features dev-server --bin api-server
// (Build-Ausgabe in CARGO_TARGET_DIR, sonst app/target)
//
// Nicht getestet, weil es echte Nebenwirkungen hätte: Ordnerauswahl (Dialog), erfolgreiches Öffnen/Starten
// (startet Programme) und erfolgreiches Löschen (Papierkorb).

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const GOLDEN = path.join(HERE, 'golden', 'api.json');
const PORT = 8798;
const BASE = `http://localhost:${PORT}`;
const UPDATE = process.argv.includes('--update');
const RUST_ARG = process.argv.find((a) => a === '--rust' || a.startsWith('--rust='));
const RUST_EXE = RUST_ARG && (RUST_ARG.includes('=') ? RUST_ARG.slice(7)
  : path.join(process.env.CARGO_TARGET_DIR || path.join(ROOT, 'app', 'target'), 'debug', process.platform === 'win32' ? 'api-server.exe' : 'api-server'));
if (process.platform !== 'win32') { console.error('Nur unter Windows (die Referenz enthält Windows-Pfade).'); process.exit(2); }
if (RUST_EXE && UPDATE) { console.error('--update nur mit dem PowerShell-Server (er ist die Referenz).'); process.exit(2); }
if (RUST_EXE && !fs.existsSync(RUST_EXE)) { console.error(`Testserver nicht gefunden: ${RUST_EXE}`); process.exit(2); }

// ------------------------------------------------------------ Testordner
// realpath: os.tmpdir() kann eine kurze 8.3-Form liefern (z. B. RUNNER~1), PowerShell schreibt die lange
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dashboard-test-')));
const P = (...parts) => path.join(TMP, ...parts);
const FIXED = new Date('2026-01-15T10:00:00Z');

function file(rel, content, date = FIXED) {
  const f = P(rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, content);
  fs.utimesSync(f, date, date);
}

function setupFixtures() {
  file('scan/Alpha/README.md', '# Alpha', new Date('2026-02-01T08:30:00Z'));
  file('scan/Alpha/start.bat', '@echo off');
  file('scan/Alpha/scripts/run.ps1', 'Write-Host hi');
  file('scan/Alpha/node_modules/x.js', 'neuer, aber ausgeschlossen', new Date('2026-06-01T00:00:00Z'));
  file('scan/Gamma/notes.txt', 'Gamma');
  fs.mkdirSync(P('scan/Beta'), { recursive: true });                  // leerer Ordner
  fs.mkdirSync(P('scan/.punktordner'), { recursive: true });          // beginnt mit Punkt: nicht anzeigen
  fs.mkdirSync(P('scan/Versteckt'), { recursive: true });             // Attribut "versteckt": nicht anzeigen
  spawnSync('attrib', ['+h', P('scan/Versteckt')]);
  file('scan2/Delta/main.rs', 'fn main() {}');
  file('extern/Extern/index.html', '<!doctype html>');
  fs.mkdirSync(P('extern/Extern2'), { recursive: true });
  fs.mkdirSync(P('extern/Extern3'), { recursive: true });
  fs.mkdirSync(P('data'), { recursive: true });
  // Ordnerzeiten zuletzt setzen (Anlegen von Dateien ändert sie)
  for (const d of ['scan/Alpha', 'scan/Beta', 'scan/Gamma', 'scan2/Delta', 'extern/Extern', 'extern/Extern2', 'extern/Extern3']) {
    fs.utimesSync(P(d), FIXED, FIXED);
  }
}

// ------------------------------------------------------------ Fälle
// <TMP> wird durch den Testordner ersetzt. Reihenfolge zählt: spätere Fälle bauen auf früheren auf.
const ALPHA = '<TMP>\\scan\\Alpha';
const BETA = '<TMP>\\scan\\Beta';
const EXT = '<TMP>\\extern\\Extern';
const longText = (n) => 'x'.repeat(n);

const CASES = [
  ['ping', 'GET', '/api/ping'],
  ['projekte: schnell, ohne Cache', 'GET', '/api/projects?hidden=1&quick=1'],
  ['projekte: vollständig', 'GET', '/api/projects?hidden=1'],
  ['projekte: Cache, schnell', 'GET', '/api/projects?hidden=1&quick=1'],

  // Metadaten
  ['speichern: alle Felder', 'PUT', '/api/project', { id: ALPHA, status: 'aktiv', priority: 'hoch', deadline: '2026-12-31', notes: 'Notiz\nZeile 2', description: '  Beschreibung\tmit Tab  ', links: [{ title: 'Doku', url: 'https://example.com/doku' }, { title: '', url: 'file:///C:/x' }] }],
  ['speichern: Kleinschreibung der ID egal', 'PUT', '/api/project', { id: ALPHA.toLowerCase().replace('<tmp>', '<TMP>'), priority: 'mittel' }],
  ['kategorien anlegen', 'PUT', '/api/settings/categories', { categories: [{ name: 'Arbeit', color: '#e0a84f' }, { name: 'Privat', color: '#E07B5A' }] }],
  ['speichern: Kategorie (andere Schreibweise)', 'PUT', '/api/project', { id: ALPHA, category: 'arbeit' }],
  ['speichern: leere Deadline wird null', 'PUT', '/api/project', { id: BETA, deadline: '' }],
  ['fehler: Status', 'PUT', '/api/project', { id: ALPHA, status: 'erledigt' }],
  ['fehler: Priorität', 'PUT', '/api/project', { id: ALPHA, priority: 'dringend' }],
  ['fehler: Deadline-Format', 'PUT', '/api/project', { id: ALPHA, deadline: '31.12.2026' }],
  ['fehler: Deadline unmöglich', 'PUT', '/api/project', { id: ALPHA, deadline: '2026-02-30' }],
  ['fehler: Notizen kein Text', 'PUT', '/api/project', { id: ALPHA, notes: 5 }],
  ['fehler: Notizen zu lang', 'PUT', '/api/project', { id: ALPHA, notes: longText(20001) }],
  ['fehler: Beschreibung zu lang', 'PUT', '/api/project', { id: ALPHA, description: longText(201) }],
  ['fehler: Kategorie unbekannt', 'PUT', '/api/project', { id: ALPHA, category: 'Gibtsnicht' }],
  ['fehler: Kategorie kein Text', 'PUT', '/api/project', { id: ALPHA, category: 3 }],
  ['fehler: Links keine Liste', 'PUT', '/api/project', { id: ALPHA, links: 'x' }],
  ['fehler: Link ohne Felder', 'PUT', '/api/project', { id: ALPHA, links: ['x'] }],
  ['fehler: Link-URL ungültig', 'PUT', '/api/project', { id: ALPHA, links: [{ title: 'a', url: 'javascript:alert(1)' }] }],
  ['fehler: Link-Titel zu lang', 'PUT', '/api/project', { id: ALPHA, links: [{ title: longText(201), url: 'https://a.b' }] }],
  ['fehler: zu viele Links', 'PUT', '/api/project', { id: ALPHA, links: Array.from({ length: 31 }, (_, i) => ({ title: `L${i}`, url: `https://a.b/${i}` })) }],
  ['fehler: unbekanntes Projekt', 'PUT', '/api/project', { id: '<TMP>\\scan\\Gibtsnicht', status: 'idee' }],
  ['fehler: Projekt-ID fehlt', 'PUT', '/api/project', { status: 'idee' }],

  // To-dos
  ['todos: speichern', 'PUT', '/api/project', { id: ALPHA, todos: [{ text: '  Erste\tAufgabe ', done: false }, { text: 'Zweite', done: true }, { text: 'Dritte ohne done' }] }],
  ['todos: bleiben beim Speichern anderer Felder', 'PUT', '/api/project', { id: ALPHA, priority: 'mittel' }],
  ['fehler todos: keine Liste', 'PUT', '/api/project', { id: ALPHA, todos: 'x' }],
  ['fehler todos: Eintrag kein Objekt', 'PUT', '/api/project', { id: ALPHA, todos: ['x'] }],
  ['fehler todos: done kein Wahrheitswert', 'PUT', '/api/project', { id: ALPHA, todos: [{ text: 'a', done: 'ja' }] }],
  ['fehler todos: leerer Text', 'PUT', '/api/project', { id: ALPHA, todos: [{ text: '   ', done: false }] }],
  ['fehler todos: Text zu lang', 'PUT', '/api/project', { id: ALPHA, todos: [{ text: longText(301), done: false }] }],
  ['fehler todos: zu viele', 'PUT', '/api/project', { id: ALPHA, todos: Array.from({ length: 201 }, (_, i) => ({ text: `T${i}`, done: false })) }],
  ['todos: leere Liste', 'PUT', '/api/project', { id: BETA, todos: [] }],
  ['todos: ein einziger Eintrag bleibt eine Liste', 'PUT', '/api/project', { id: BETA, todos: [{ text: 'Nur eine', done: false }] }],
  ['todos: ein Eintrag nach dem Neuladen', 'GET', '/api/projects?hidden=1'],

  // Datum eines To-dos, Anpinnen
  ['todos: mit Datum', 'PUT', '/api/project', { id: BETA, todos: [{ text: 'Mit Datum', done: false, due: '2026-12-31' }, { text: 'Ohne', done: false, due: null }, { text: 'Leer', done: true, due: '' }] }],
  ['fehler todos: Datum unmöglich', 'PUT', '/api/project', { id: BETA, todos: [{ text: 'a', done: false, due: '2026-02-30' }] }],
  ['fehler todos: Datum kein Text', 'PUT', '/api/project', { id: BETA, todos: [{ text: 'a', done: false, due: 5 }] }],
  ['anpinnen', 'PUT', '/api/project', { id: BETA, pinned: true }],
  ['anpinnen: bleibt beim Speichern anderer Felder', 'PUT', '/api/project', { id: BETA, notes: 'x' }],
  ['fehler anpinnen: kein Wahrheitswert', 'PUT', '/api/project', { id: BETA, pinned: 'ja' }],
  ['datum und anpinnen nach dem Neuladen', 'GET', '/api/projects?hidden=1'],
  ['anpinnen: lösen', 'PUT', '/api/project', { id: BETA, pinned: false, notes: '', todos: [{ text: 'Nur eine', done: false }] }],

  // Startziel
  ['start: Datei', 'PUT', '/api/project', { id: ALPHA, start: { type: 'file', value: '.\\start.bat' } }],
  ['start: Datei mit Schrägstrich', 'PUT', '/api/project', { id: ALPHA, start: { type: 'file', value: 'scripts/run.ps1' } }],
  ['start: absoluter Pfad im Projekt', 'PUT', '/api/project', { id: ALPHA, start: { type: 'file', value: `${ALPHA}\\start.bat` } }],
  ['start: Webadresse', 'PUT', '/api/project', { id: ALPHA, start: { type: 'url', value: 'http://localhost:3000' } }],
  ['start: keins', 'PUT', '/api/project', { id: ALPHA, start: null }],
  ['fehler start: außerhalb', 'PUT', '/api/project', { id: ALPHA, start: { type: 'file', value: '..\\Gamma\\notes.txt' } }],
  ['fehler start: absoluter Pfad außerhalb', 'PUT', '/api/project', { id: ALPHA, start: { type: 'file', value: '<TMP>\\scan\\Gamma\\notes.txt' } }],
  ['fehler start: Datei fehlt', 'PUT', '/api/project', { id: ALPHA, start: { type: 'file', value: 'gibtsnicht.bat' } }],
  ['fehler start: Webadresse ungültig', 'PUT', '/api/project', { id: ALPHA, start: { type: 'url', value: 'ftp://x' } }],
  ['fehler start: Typ', 'PUT', '/api/project', { id: ALPHA, start: { type: 'app', value: 'x' } }],
  ['fehler start: Format', 'PUT', '/api/project', { id: ALPHA, start: 'start.bat' }],
  ['start-kandidaten', 'GET', `/api/start-candidates?id=${encodeURIComponent(ALPHA)}`],
  ['start-kandidaten: unbekanntes Projekt', 'GET', `/api/start-candidates?id=${encodeURIComponent('<TMP>\\scan\\Gibtsnicht')}`],

  // Neues Projekt
  ['anlegen', 'POST', '/api/projects', { name: 'Neu 1' }],
  ['fehler anlegen: gibt es schon', 'POST', '/api/projects', { name: 'neu 1' }],
  ['fehler anlegen: leer', 'POST', '/api/projects', { name: '  ' }],
  ['fehler anlegen: Zeichen', 'POST', '/api/projects', { name: 'a/b' }],
  ['fehler anlegen: Punkt vorne', 'POST', '/api/projects', { name: '.x' }],
  ['fehler anlegen: Punkt hinten', 'POST', '/api/projects', { name: 'x.' }],
  ['fehler anlegen: reserviert', 'POST', '/api/projects', { name: 'con.txt' }],
  ['fehler anlegen: zu lang', 'POST', '/api/projects', { name: longText(101) }],
  ['fehler anlegen: kein Text', 'POST', '/api/projects', { name: 5 }],
  ['fehler anlegen: Scan-Ordner unbekannt', 'POST', '/api/projects', { name: 'Neu 2', root: '<TMP>\\extern' }],

  // Ausblenden
  ['ausblenden', 'POST', '/api/project/hide', { id: BETA, hidden: true }],
  ['projekte ohne ausgeblendete', 'GET', '/api/projects'],
  ['einblenden', 'POST', '/api/project/hide', { id: BETA, hidden: false }],
  ['fehler ausblenden: kein bool', 'POST', '/api/project/hide', { id: BETA, hidden: 'ja' }],

  // Manuelle Projekte
  ['manuell hinzufügen', 'POST', '/api/manual', { path: `"${EXT}"`, category: 'Privat', description: 'Extern\nzwei Zeilen' }],
  ['fehler manuell: schon da', 'POST', '/api/manual', { path: EXT }],
  ['fehler manuell: über Scan-Ordner da', 'POST', '/api/manual', { path: ALPHA }],
  ['fehler manuell: relativ', 'POST', '/api/manual', { path: 'relativ\\pfad' }],
  ['fehler manuell: leer', 'POST', '/api/manual', { path: '' }],
  ['fehler manuell: Laufwerk', 'POST', '/api/manual', { path: 'C:\\' }],
  ['fehler manuell: Systemordner', 'POST', '/api/manual', { path: 'C:\\Windows\\System32' }],
  ['fehler manuell: Ordner der Benutzer', 'POST', '/api/manual', { path: 'C:\\Users' }],
  ['fehler manuell: fehlt', 'POST', '/api/manual', { path: '<TMP>\\extern\\Gibtsnicht' }],
  ['fehler manuell: Kategorie unbekannt', 'POST', '/api/manual', { path: '<TMP>\\extern\\Extern3', category: 'Nix' }],
  ['pfad ändern', 'POST', '/api/manual/relocate', { id: EXT, path: '<TMP>\\extern\\Extern2' }],
  ['fehler pfad ändern: derselbe', 'POST', '/api/manual/relocate', { id: '<TMP>\\extern\\Extern2', path: '<TMP>\\extern\\Extern2' }],
  ['fehler pfad ändern: Scan-Projekt', 'POST', '/api/manual/relocate', { id: ALPHA, path: '<TMP>\\extern\\Extern3' }],
  ['fehler pfad ändern: Ziel schon da', 'POST', '/api/manual/relocate', { id: '<TMP>\\extern\\Extern2', path: ALPHA }],
  ['fehler entfernen: Scan-Projekt', 'POST', '/api/manual/remove', { id: ALPHA }],
  ['entfernen', 'POST', '/api/manual/remove', { id: '<TMP>\\extern\\Extern2' }],
  ['manuell: Metadaten von früher bleiben', 'POST', '/api/manual', { path: '<TMP>\\extern\\Extern2' }],
  ['fehler löschen: manuelles Projekt', 'POST', '/api/project/delete', { id: '<TMP>\\extern\\Extern2' }],
  ['fehler löschen: unbekannt', 'POST', '/api/project/delete', { id: '<TMP>\\scan\\Gibtsnicht' }],

  // Scan-Ordner
  ['scan-ordner: zweiter dazu', 'PUT', '/api/settings/scanroots', { scanRoots: ['<TMP>\\scan', '<TMP>\\scan2\\'] }],
  ['projekte mit zwei Scan-Ordnern', 'GET', '/api/projects?hidden=1'],
  ['fehler scan-ordner: doppelt', 'PUT', '/api/settings/scanroots', { scanRoots: ['<TMP>\\scan', '<TMP>\\SCAN'] }],
  ['fehler scan-ordner: keine Liste', 'PUT', '/api/settings/scanroots', { scanRoots: '<TMP>\\scan' }],
  ['fehler scan-ordner: kein Pfad', 'PUT', '/api/settings/scanroots', { scanRoots: [5] }],
  ['fehler scan-ordner: fehlt', 'PUT', '/api/settings/scanroots', { scanRoots: ['<TMP>\\gibtsnicht'] }],
  ['fehler scan-ordner: Ordner der Benutzer', 'PUT', '/api/settings/scanroots', { scanRoots: ['<TMP>\\scan', 'c:\\users\\'] }],
  ['scan-ordner: einer im anderen', 'PUT', '/api/settings/scanroots', { scanRoots: ['<TMP>\\scan', ALPHA] }],
  ['fehler löschen: enthält einen Scan-Ordner', 'POST', '/api/project/delete', { id: ALPHA }],
  ['scan-ordner: keiner', 'PUT', '/api/settings/scanroots', { scanRoots: [] }],
  ['fehler anlegen: kein Scan-Ordner', 'POST', '/api/projects', { name: 'Neu 3' }],
  ['projekte ohne Scan-Ordner', 'GET', '/api/projects?hidden=1'],
  ['scan-ordner: wieder da', 'PUT', '/api/settings/scanroots', { scanRoots: ['<TMP>\\scan'] }],

  // Kategorien
  ['kategorie umbenennen', 'PUT', '/api/settings/categories', { categories: [{ name: 'Job', color: '#e0a84f', from: 'Arbeit' }, { name: 'Privat', color: '#e07b5a' }] }],
  ['kategorie löschen', 'PUT', '/api/settings/categories', { categories: [{ name: 'Job', color: '#e0a84f' }] }],
  ['fehler kategorie: reserviert', 'PUT', '/api/settings/categories', { categories: [{ name: 'alle', color: '#e0a84f' }] }],
  ['fehler kategorie: reserviert (englisch)', 'PUT', '/api/settings/categories', { categories: [{ name: 'No Category', color: '#e0a84f' }] }],
  ['fehler kategorie: doppelt', 'PUT', '/api/settings/categories', { categories: [{ name: 'A', color: '#e0a84f' }, { name: 'a', color: '#e07b5a' }] }],
  ['fehler kategorie: Farbe', 'PUT', '/api/settings/categories', { categories: [{ name: 'A', color: '#000000' }] }],
  ['fehler kategorie: Name zu lang', 'PUT', '/api/settings/categories', { categories: [{ name: longText(41), color: '#e0a84f' }] }],
  ['fehler kategorie: keine Liste', 'PUT', '/api/settings/categories', { categories: {} }],
  ['fehler kategorie: ohne Felder', 'PUT', '/api/settings/categories', { categories: ['A'] }],

  // Öffnen (nur Fehlerfälle)
  ['fehler öffnen: Ziel unbekannt', 'POST', '/api/open', { id: ALPHA, target: 'drucker' }],
  ['fehler öffnen: Link nicht gespeichert', 'POST', '/api/open', { id: ALPHA, target: 'link', url: 'https://evil.example' }],
  ['fehler öffnen: kein Startziel', 'POST', '/api/open', { id: ALPHA, target: 'start' }],
  ['fehler öffnen: Projekt unbekannt', 'POST', '/api/open', { id: '<TMP>\\x', target: 'folder' }],

  // Allgemeine Fehler
  ['fehler: unbekannter Pfad', 'GET', '/api/gibtsnicht'],
  ['fehler: Methode', 'POST', '/index.html', {}],
  ['fehler: Content-Type', 'PUT', '/api/project', null, { 'Content-Type': 'text/plain' }, '{}'],
  ['fehler: fremde Herkunft', 'GET', '/api/ping', undefined, { Origin: 'https://evil.example' }],
  ['fehler: kein JSON', 'PUT', '/api/project', null, { 'Content-Type': 'application/json' }, '{kaputt'],
  ['fehler: kein Objekt', 'PUT', '/api/project', [1, 2]],
  ['statisch: Startseite', 'GET', '/'],
  // Laufwerkspfad (%5C = "\"). Ein "/../" entfernt fetch schon vor dem Senden, und unter Windows weist
  // http.sys jedes ".." selbst ab, bevor der PowerShell-Server es sieht; so erreicht der Fall die Prüfung im Server.
  ['statisch: verboten', 'GET', '/C:%5CWindows%5Cwin.ini'],

  // Export / Import
  ['export', 'GET', '/api/export'],
  ['fehler import: andere App', 'POST', '/api/import', { app: 'etwas-anderes', data: { settings: {} } }],
  ['fehler import: keine Daten', 'POST', '/api/import', { foo: 1 }],
  ['fehler import: Export ohne Daten', 'POST', '/api/import', { app: 'projectdeck' }],
  ['fehler import: projects keine Zuordnung', 'POST', '/api/import', { version: 2, projects: [] }],
  ['fehler import: Version Text', 'POST', '/api/import', { version: 'zwei', settings: {} }],
  ['fehler import: zu neu', 'POST', '/api/import', { version: 99, settings: {} }],
  ['fehler import: anderes Betriebssystem', 'POST', '/api/import', { app: 'projectdeck', data: { version: 2, settings: { scanRoots: ['/Users/name/Projekte'] }, projects: { '/Users/name/Projekte/A': { status: 'aktiv' } } } }],
  ['fehler import: zu umfangreich', 'POST', '/api/import', { projects: { [ALPHA]: { links: Array.from({ length: 31 }, (_, i) => ({ title: `L${i}`, url: `https://a.b/${i}` })) } } }],
  ['export: unverändert nach abgelehntem Import', 'GET', '/api/export'],
  ['import: Export-Datei', 'POST', '/api/import', { app: 'projectdeck', exportedAt: '2026-01-01T00:00:00Z', data: {
    version: 2,
    settings: { scanRoots: ['<TMP>\\scan2'], hiddenPaths: [], categories: [{ name: 'Import', color: '#7fb3a3' }, { name: 'import', color: '#e0a84f' }, { name: 'Falsche Farbe', color: 'rot' }] },
    projects: { '<TMP>\\scan2\\Delta': { status: 'aktiv', category: 'Import', unbekannt: 'fliegt raus', todos: [{ text: 'Import-Aufgabe', done: true }, { text: '' }, 'kaputt', { text: 'done kaputt', done: 'ja' }] }, 'kein Pfad': { status: 'aktiv' } },
  } }],
  ['projekte nach Import', 'GET', '/api/projects'],
  ['export nach Import', 'GET', '/api/export'],
  ['import: Angaben ohne Ordner', 'POST', '/api/import', { settings: { scanRoots: ['<TMP>\\scan2'] }, projects: { '<TMP>\\scan2\\Alt': { notes: 'von früher' } } }],
  ['fehler anlegen: alte Angaben', 'POST', '/api/projects', { name: 'Alt' }],
  ['anlegen: alte Angaben übernehmen', 'POST', '/api/projects', { name: 'Alt', oldData: 'keep' }],
  ['import: alte Export-Datei (Name vor der Umbenennung)', 'POST', '/api/import', { app: 'projekt-dashboard', data: { settings: { scanRoots: ['<TMP>\\scan'] } } }],
  ['import: reine dashboard.json', 'POST', '/api/import', { settings: { scanRoots: ['<TMP>\\scan'] } }],

  // Zum Schluss: kaputte Datendatei wird gesichert, es geht leer weiter
  ['gesperrte Datendatei: Fehler statt leerer Daten', 'PUT', '/api/settings/scanroots', { scanRoots: [] }, undefined, undefined, () => {
    fs.renameSync(P('data/dashboard.json'), P('data/beiseite.json'));
    fs.mkdirSync(P('data/dashboard.json'));                            // ein Ordner lässt sich nicht als Datei lesen
  }],
  ['wieder lesbar: nichts verloren', 'GET', '/api/export', undefined, undefined, undefined, () => {
    fs.rmdirSync(P('data/dashboard.json'));
    fs.renameSync(P('data/beiseite.json'), P('data/dashboard.json'));
  }],
  ['kaputte Datendatei', 'GET', '/api/projects?hidden=1', undefined, undefined, undefined, () => fs.writeFileSync(P('data/dashboard.json'), '{ kaputt')],
];

// ------------------------------------------------------------ Hilfsfunktionen
const tmpJson = JSON.stringify(TMP).slice(1, -1);   // Pfad wie er in JSON steht (\\ statt \)

function fill(v) {
  if (typeof v === 'string') return v.replaceAll('<TMP>', TMP);
  if (Array.isArray(v)) return v.map(fill);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [fill(k), fill(x)]));
  return v;
}

// Antwort vergleichbar machen: Testordner -> <TMP>, Zeitstempel, die sich bei jedem Lauf ändern -> Platzhalter
function normalize(v, key = '') {
  if (typeof v === 'string') {
    let s = v.split(TMP).join('<TMP>');
    if (key === 'updatedAt' || key === 'exportedAt') s = '<ZEIT>';
    if (key === 'brokenFile') s = s.replace(/\d{8}-\d{6}$/, '<ZEIT>');
    if (key === 'detail') s = '<SYSTEMMELDUNG>';
    if (s.startsWith('Die Datendatei lässt sich gerade nicht lesen (')) s = s.replace(/\(.*\)/, '(<SYSTEMMELDUNG>)');
    if (key === 'backup' && s) s = s.replace(/\d{8}-\d{6}-\d{3}$/, '<ZEIT>');
    return s;
  }
  if (Array.isArray(v)) return v.map((x) => normalize(x));
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      if (k === 'folderId') continue;       // merkt sich nur das Rust-Backend
      out[k.split(TMP).join('<TMP>')] = normalize(x, k);
    }
    // Leerer Ordner: "Zuletzt geändert" ist die Ordnerzeit, die das Anlegen von Unterordnern verändert
    if ('lastModified' in out && out.lastModifiedFile === null && out.lastModified) out.lastModified = '<ORDNERZEIT>';
    return out;
  }
  return v;
}

async function request(method, urlPath, body, headers, rawBody) {
  const opt = { method, headers: { ...(headers || {}) } };
  if (rawBody !== undefined) opt.body = rawBody;
  else if (body !== undefined && body !== null) {
    opt.headers['Content-Type'] ??= 'application/json';
    opt.body = JSON.stringify(fill(body));
  } else if (method !== 'GET') {
    opt.headers['Content-Type'] ??= 'application/json';
  }
  const res = await fetch(BASE + fill(urlPath).replaceAll('%3CTMP%3E', encodeURIComponent(TMP)), opt);
  const text = await res.text();
  let data;
  const type = res.headers.get('content-type') || '';
  if (type.includes('application/json')) data = JSON.parse(text);
  else data = { contentType: type.split(';')[0], length: text.length > 0 ? 'nicht leer' : 'leer' };
  return { status: res.status, body: normalize(data) };
}

async function waitForServer(proc) {
  for (let i = 0; i < 100; i++) {
    if (proc.exitCode !== null) throw new Error(`Server beendet (Code ${proc.exitCode})`);
    try { const r = await fetch(`${BASE}/api/ping`); if (r.ok) return; } catch { /* noch nicht da */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Server antwortet nicht');
}

function diffText(a, b) {
  const A = JSON.stringify(a, null, 2).split('\n');
  const B = JSON.stringify(b, null, 2).split('\n');
  const out = [];
  for (let i = 0; i < Math.max(A.length, B.length) && out.length < 12; i++) {
    if (A[i] !== B[i]) out.push(`    Zeile ${i + 1}: erwartet ${A[i] ?? '–'}\n             bekommen ${B[i] ?? '–'}`);
  }
  return out.join('\n');
}

// ------------------------------------------------------------ Ablauf
setupFixtures();
const server = RUST_EXE
  ? spawn(RUST_EXE, ['--port', String(PORT), '--data-dir', P('data'), '--default-scan-root', P('scan'), '--dash-dir', ROOT],
    { stdio: 'ignore', windowsHide: true })
  : spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'legacy', 'server.ps1'),
    '-Port', String(PORT), '-DataDirOverride', P('data'), '-DefaultScanRootOverride', P('scan')], { stdio: 'ignore', windowsHide: true });
console.log(`Server: ${RUST_EXE ? `Rust (${RUST_EXE})` : 'PowerShell (legacy/server.ps1)'}`);

let failed = 0;
const results = [];
try {
  await waitForServer(server);
  // Der PowerShell-Server beendet sich nach 20 s ohne Heartbeat: regelmäßig einen senden (nicht Teil der Fälle)
  let lastBeat = 0;
  for (const [name, method, urlPath, body, headers, rawBody, before] of CASES) {
    if (Date.now() - lastBeat > 5000) { await request('POST', '/api/heartbeat', {}); lastBeat = Date.now(); }
    if (before) before();
    const response = await request(method, urlPath, body, headers, rawBody);
    results.push({ name, request: { method, path: urlPath, ...(body !== undefined && body !== null ? { body } : {}) }, response });
  }
  // Jeder Import sichert die vorherige Datei
  const importBackups = fs.readdirSync(P('data')).filter((f) => f.startsWith('dashboard.json.vor-import-'));
  results.push({ name: 'sicherungen vor dem Import', request: null, response: { backupCount: importBackups.length } });
  // Nach "kaputte Datendatei" muss eine Sicherung existieren
  const backups = fs.readdirSync(P('data')).filter((f) => f.startsWith('dashboard.json.bak-'));
  results.push({ name: 'tägliche Sicherung', request: null, response: { backupCount: fs.readdirSync(P('data')).filter((f) => /^dashboard\.auto-\d{8}\.json$/.test(f)).length } });
  results.push({ name: 'sicherung der kaputten Datei', request: null, response: { backupCount: backups.length } });
} finally {
  server.kill();
  fs.rmSync(TMP, { recursive: true, force: true });
}

if (UPDATE) {
  fs.mkdirSync(path.dirname(GOLDEN), { recursive: true });
  fs.writeFileSync(GOLDEN, JSON.stringify(results, null, 2) + '\n');
  console.log(`Referenz geschrieben: ${results.length} Fälle -> ${path.relative(ROOT, GOLDEN)}`);
} else {
  const golden = JSON.parse(fs.readFileSync(GOLDEN, 'utf8'));
  const byName = new Map(golden.map((g) => [g.name, g]));
  for (const r of results) {
    const g = byName.get(r.name);
    if (!g) { failed++; console.log(`NEU     ${r.name} (fehlt in der Referenz)`); continue; }
    if (JSON.stringify(g.response) !== JSON.stringify(r.response)) {
      failed++;
      console.log(`FEHLER  ${r.name}\n${diffText(g.response, r.response)}`);
    }
  }
  for (const g of golden) if (!results.some((r) => r.name === g.name)) { failed++; console.log(`FEHLT   ${g.name}`); }
  console.log(`\n${results.length - failed} von ${results.length} Fällen wie in der Referenz.`);
}

process.exit(failed ? 1 : 0);
