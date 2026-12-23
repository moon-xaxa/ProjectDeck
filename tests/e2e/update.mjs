// Test des Updaters mit dem echten Programm (AppImage, nur Linux in der CI).
//
// Ein lokaler Server spielt GitHub und bietet eine neuere Version an, unterschrieben mit einem eigenen Testschlüssel:
//   1. Verändertes Paket: Die Unterschrift passt nicht, das Programm bleibt, wie es ist, und läuft weiter.
//   2. Alte Version als neue ausgegeben: Die Unterschrift nennt eine andere Version, ebenfalls abgelehnt.
//   3. Richtiges Paket: Das Programm ersetzt sich selbst und startet neu.
// Die Frage nach dem Update bestätigt app/src-tauri/src/e2e-update.js (nur im Debug-Build).
//
// Aufruf: node tests/e2e/update.mjs <Programm.AppImage>
// Daneben liegen zwei Unterschriften: <Programm.AppImage>.alt.sig (für die gebaute Version) und .sig (für NEW_VERSION).
// Das Programm muss mit der Update-Adresse http://127.0.0.1:47615/latest.json gebaut sein (siehe e2e.yml). Alle Daten
// liegen in einem temporären Ordner.

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

if (process.platform !== 'linux' || !process.env.CI) {
  console.error('Nur für die CI unter Linux gedacht (beendet jedes laufende ProjectDeck).');
  process.exit(2);
}

const PORT = 47615;
const NEW_VERSION = '99.0.0';      // auch in e2e.yml
const built = path.resolve(process.argv[2]);
const good = fs.readFileSync(built);
const signature = fs.readFileSync(`${built}.sig`, 'utf8');
const oldSignature = fs.readFileSync(`${built}.alt.sig`, 'utf8');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'projectdeck-update-'));
const APP = path.join(TMP, 'ProjectDeck.AppImage');
const DATA = path.join(TMP, 'data', 'io.github.moon-xaxa.projectdeck');
const LOG = path.join(DATA, 'server.log');

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const hash = (data) => createHash('sha256').update(data).digest('hex');
const appHash = () => hash(fs.readFileSync(APP));
const logText = () => (fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8') : '');
const starts = () => (logText().match(/ gestartet/g) || []).length;
const running = () => spawnSync('pgrep', ['-x', 'projectdeck']).status === 0;

async function until(what, fn, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return;
    await sleep(100);
  }
  throw new Error(`Zeit abgelaufen (${ms / 1000} s): ${what}`);
}

async function stop() {
  spawnSync('pkill', ['-x', 'projectdeck']);
  await until('Programm beendet', () => !running(), 10000);
}

// Bietet das Paket { data, signature } genau einmal an. Danach gibt es nichts Neues, sonst aktualisierte sich das
// Programm endlos.
let payload = null;
let downloads = 0;
const server = http.createServer((req, res) => {
  if (req.url === '/latest.json' && payload) {
    const platform = { signature: payload.signature, url: `http://127.0.0.1:${PORT}/paket.AppImage` };
    res.writeHead(200, { 'Content-Type': 'application/json' })
      .end(JSON.stringify({ version: NEW_VERSION, platforms: { 'linux-x86_64': platform } }));
  } else if (req.url === '/paket.AppImage' && payload) {
    const { data } = payload;
    payload = null;
    res.writeHead(200, { 'Content-Length': data.length });
    res.end(data, () => { downloads++; });
  } else {
    res.writeHead(204).end();
  }
});

/** Frisch „installiertes“ Programm starten: gleicher Inhalt mit einem Byte mehr, damit man das Ersetzen erkennt. */
async function startApp() {
  await stop();
  fs.rmSync(DATA, { recursive: true, force: true });
  fs.mkdirSync(DATA, { recursive: true });
  // Ohne Datendatei käme die Ersteinrichtung, und über einem offenen Dialog fragt das Programm nicht
  fs.writeFileSync(path.join(DATA, 'dashboard.json'), JSON.stringify({ version: 2, settings: { scanRoots: [] }, projects: {} }));
  fs.writeFileSync(APP, Buffer.concat([good, Buffer.from([0])]), { mode: 0o755 });
  const dirs = Object.fromEntries(['data', 'config', 'cache'].map((d) => [`XDG_${d.toUpperCase()}_HOME`, path.join(TMP, d)]));
  const out = fs.openSync(path.join(TMP, 'ausgabe.txt'), 'a');
  spawn(APP, [], { env: { ...process.env, ...dirs, PROJECTDECK_E2E: 'update' }, stdio: ['ignore', out, out], detached: true }).unref();
  await until('Programm gestartet', () => starts() === 1, 30000);
}

/** Das Programm lädt das Paket, installiert es aber nicht und läuft weiter. */
async function rejects(what, offer) {
  await startApp();
  const before = appHash();
  const count = downloads;
  payload = offer;
  await until(`${what}: geladen`, () => downloads === count + 1, 60000);
  await until(`${what}: abgelehnt`, () => logText().includes('Update fehlgeschlagen'), 20000);
  await sleep(1000);
  assert.equal(appHash(), before, `${what}: wurde installiert`);
  assert.equal(starts(), 1, `${what}: Programm hat neu gestartet`);
  assert.ok(running(), `${what}: Programm läuft nicht mehr`);
  console.log(`ok      ${what}: ${logText().match(/Update fehlgeschlagen: .*/)[0]}`);
}

let code = 0;
try {
  await new Promise((resolve) => { server.listen(PORT, '127.0.0.1', resolve); });

  const changed = Buffer.from(good);
  changed[changed.length - 1] ^= 1;
  await rejects('verändertes Paket', { data: changed, signature });
  await rejects('alte Version als neue ausgegeben', { data: good, signature: oldSignature });

  await startApp();
  payload = { data: good, signature };
  await until('Paket geladen', () => downloads === 3, 60000);
  await until('Programm ersetzt', () => appHash() === hash(good), 30000);
  await until('Programm neu gestartet', () => starts() === 2, 30000);
  await sleep(3000);
  assert.ok(running(), 'Programm läuft nach dem Neustart nicht');
  assert.ok(logText().includes(`Update auf ${NEW_VERSION} wird installiert`), 'Eintrag im Protokoll fehlt');
  console.log('ok      Update installiert und neu gestartet');
} catch (e) {
  code = 1;
  console.log(`FEHLER  ${e.message}\n\nProtokoll:\n${logText()}`);
  const out = path.join(TMP, 'ausgabe.txt');
  if (fs.existsSync(out)) console.log(`Ausgabe:\n${fs.readFileSync(out, 'utf8')}`);
} finally {
  spawnSync('pkill', ['-x', 'projectdeck']);
  server.close();
  await sleep(500);
  fs.rmSync(TMP, { recursive: true, force: true });
}
process.exit(code);
