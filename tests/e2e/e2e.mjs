// Automatischer Oberflächentest der echten App über tauri-driver (WebDriver).
// Läuft in der CI unter Windows (msedgedriver passend zur WebView2-Version) und Linux (WebKitWebDriver + Xvfb);
// macOS wird von tauri-driver nicht unterstützt.
//
// Voraussetzungen:
//   - Test-Build der App: im Ordner app `npx tauri build --debug --no-bundle`
//   - tauri-driver (`cargo install tauri-driver --locked`), unter Windows msedgedriver im PATH
//     oder über NATIVE_DRIVER, unter Linux WebKitWebDriver (webkit2gtk-driver) und ein X-Server (xvfb-run)
//   - `npm ci` in tests/e2e
// Aufruf: node tests/e2e/e2e.mjs [--allow-data-reset] [--native-driver=<Pfad>]
//   (Optionen auch als Umgebungsvariablen PD_E2E_ALLOW_DATA_RESET=1 und NATIVE_DRIVER; die Kommandozeile
//   ist für Windows gedacht, wo der Test über gsudo läuft und Umgebungsvariablen evtl. nicht ankommen)
//
// ACHTUNG: Löscht und beschreibt den echten Datenordner der App (io.github.moon-xaxa.projectdeck) und beendet
// jedes laufende ProjectDeck (auch ein installiertes). Daher nur in der CI oder mit PD_E2E_ALLOW_DATA_RESET=1.
// Das Programm wird unter CARGO_TARGET_DIR (sonst app/target) gesucht oder über PD_APP angegeben.
//
// Ablauf (sechs Starts der App):
//   1. Ersteinrichtung: ohne dashboard.json erscheint der Begrüßungsdialog, "Überspringen" speichert.
//   2. Hauptablauf: Karten aus dem Scan-Ordner, neues Projekt anlegen, Beschreibung/Status/To-do ändern.
//   3. Speichern beim Schließen: Eingabe und sofort danach das Fenster schließen (wie Klick auf das X).
//   4. Speichern beim Schließen, während im Text eines To-dos getippt wird.
//   5. Schließen ohne offene Änderungen: Fenster geht sofort zu, dashboard.json bleibt unverändert.
//   6. Tastenkürzel von überall: Das Programm läuft nach dem Schließen weiter, das Kürzel holt es zurück, Beenden beendet.
// Nach jedem Start: keine Fehlermeldung (Toast), keine Fehler in der Konsole.

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { Builder, By, Capabilities, Key, until } from 'selenium-webdriver';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const WIN = process.platform === 'win32';
const EXE = WIN ? 'projectdeck.exe' : 'projectdeck';
const APP = process.env.PD_APP || path.join(process.env.CARGO_TARGET_DIR || path.join(ROOT, 'app', 'target'), 'debug', EXE);
const IDENT = 'io.github.moon-xaxa.projectdeck';
const DATA_DIR = WIN
  ? path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), IDENT)
  : path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), IDENT);
const DATA_FILE = path.join(DATA_DIR, 'dashboard.json');
const OUT = path.join(HERE, 'out');
const TAURI_DRIVER = process.env.TAURI_DRIVER || path.join(os.homedir(), '.cargo', 'bin', WIN ? 'tauri-driver.exe' : 'tauri-driver');
const PORT = 4444;
const ARG = (name) => {
  const a = process.argv.find((x) => x === `--${name}` || x.startsWith(`--${name}=`));
  return a === undefined ? undefined : (a.includes('=') ? a.slice(a.indexOf('=') + 1) : '1');
};
const NATIVE_DRIVER = ARG('native-driver') || process.env.NATIVE_DRIVER;
const ALLOW_RESET = Boolean(process.env.CI) || process.env.PD_E2E_ALLOW_DATA_RESET === '1' || ARG('allow-data-reset') === '1';

// realpath: os.tmpdir() kann unter Windows eine kurze 8.3-Form liefern (RUNNER~1), die App speichert die lange
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'projectdeck-e2e-')));
const SCAN = path.join(TMP, 'Projekte');
const PROJECTS = ['Alpha-App', 'Beta Werkzeug', 'Gamma'];
const NEW_NAME = 'Neues E2E-Projekt';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(...a);
const leaf = (p) => String(p).split(/[\\/]/).filter(Boolean).pop();

// ------------------------------------------------------------ Vorbereitung

if (!ALLOW_RESET) {
  console.error(`Abbruch: Der Test löscht den Datenordner ${DATA_DIR}. Nur in der CI oder mit --allow-data-reset.`);
  process.exit(2);
}
if (!fs.existsSync(APP)) {
  console.error(`App nicht gefunden: ${APP}\nVorher im Ordner app: npx tauri build --debug --no-bundle (oder Pfad über PD_APP angeben)`);
  process.exit(2);
}
fs.mkdirSync(OUT, { recursive: true });

function makeScanFolder() {
  fs.mkdirSync(SCAN, { recursive: true });
  for (const name of PROJECTS) {
    fs.mkdirSync(path.join(SCAN, name), { recursive: true });
    fs.writeFileSync(path.join(SCAN, name, 'README.md'), `# ${name}\n`);
  }
  fs.writeFileSync(path.join(SCAN, 'Gamma', 'package.json'), '{ "name": "gamma" }\n');
  // Versteckte Ordner dürfen nicht als Projekt erscheinen
  fs.mkdirSync(path.join(SCAN, '.versteckt'), { recursive: true });
}

function writeDashboard(doc) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(doc, null, 2));
}

function readDashboard() {
  return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8').replace(/^\uFEFF/, ''));
}

function projectEntry(data, folder) {
  const key = Object.keys((data && data.projects) || {}).find((k) => leaf(k) === folder);
  return key ? data.projects[key] : undefined;
}

/** Wartet, bis dashboard.json die Bedingung erfüllt (die App speichert teils verzögert). */
async function waitForData(desc, pred, ms = 10000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      last = readDashboard();
      if (pred(last)) return last;
    } catch (e) {
      last = `(nicht lesbar: ${e.message})`;
    }
    await sleep(150);
  }
  throw new Error(`${desc}: steht nach ${ms} ms nicht in dashboard.json.\nInhalt: ${typeof last === 'string' ? last : JSON.stringify(last, null, 2)}`);
}

// ------------------------------------------------------------ Prozesse

function killApp() {
  if (WIN) spawnSync('taskkill', ['/F', '/T', '/IM', EXE], { stdio: 'ignore' });
  else spawnSync('pkill', ['-x', EXE], { stdio: 'ignore' });
}

function appRunning() {
  if (WIN) {
    const r = spawnSync('tasklist', ['/FI', `IMAGENAME eq ${EXE}`, '/NH'], { encoding: 'utf8' });
    return (r.stdout || '').toLowerCase().includes(EXE);
  }
  return spawnSync('pgrep', ['-x', EXE], { stdio: 'ignore' }).status === 0;
}

async function waitAppGone(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (!appRunning()) return true;
    await sleep(100);
  }
  return false;
}

let tauriDriver = null;
let driverExpectedExit = false;
const driverLog = fs.createWriteStream(path.join(OUT, 'tauri-driver.log'));

async function startTauriDriver() {
  const args = [];
  if (NATIVE_DRIVER) args.push('--native-driver', NATIVE_DRIVER);
  // PROJECTDECK_E2E=1 gelangt über tauri-driver und den nativen Treiber bis zur App (Test-Hooks im Debug-Build)
  tauriDriver = spawn(TAURI_DRIVER, args, { env: { ...process.env, PROJECTDECK_E2E: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  tauriDriver.stdout.pipe(driverLog, { end: false });
  tauriDriver.stderr.pipe(driverLog, { end: false });
  tauriDriver.on('error', (e) => { console.error('tauri-driver konnte nicht starten:', e.message); process.exit(1); });
  tauriDriver.on('exit', (code) => {
    if (!driverExpectedExit) { console.error(`tauri-driver unerwartet beendet (${code}), siehe out/tauri-driver.log`); process.exit(1); }
  });
  const end = Date.now() + 20000;
  while (Date.now() < end) {
    const ok = await new Promise((resolve) => {
      const s = net.connect(PORT, '127.0.0.1', () => { s.end(); resolve(true); });
      s.on('error', () => resolve(false));
    });
    if (ok) return;
    await sleep(200);
  }
  throw new Error('tauri-driver lauscht nicht auf Port 4444');
}

function stopTauriDriver() {
  driverExpectedExit = true;
  if (tauriDriver) tauriDriver.kill();
}
process.on('exit', () => {
  stopTauriDriver();
  killApp();
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* aufräumen ist nicht entscheidend */ }
});

function withTimeout(promise, ms, what) {
  let t;
  return Promise.race([
    promise,
    new Promise((_, reject) => { t = setTimeout(() => reject(new Error(`${what}: Zeitüberschreitung nach ${ms} ms`)), ms); }),
  ]).finally(() => clearTimeout(t));
}

// ------------------------------------------------------------ WebDriver-Hilfen

async function startApp() {
  killApp();
  const caps = new Capabilities();
  caps.setBrowserName('wry');
  caps.set('tauri:options', { application: APP });
  const driver = await withTimeout(
    new Builder().withCapabilities(caps).usingServer(`http://127.0.0.1:${PORT}/`).build(),
    120000,
    'Sitzung starten',
  );
  await driver.manage().setTimeouts({ implicit: 0, script: 30000, pageLoad: 60000 });
  // Seite fertig geladen und Test-Hooks aktiv (sonst wären die Fehlerprüfungen wertlos)
  await driver.wait(async () => driver.executeScript('return document.readyState === "complete" && !!window.__pdE2E'), 30000,
    'Seite lädt nicht oder Test-Hooks fehlen (PROJECTDECK_E2E=1 im Debug-Build?)');
  return driver;
}

async function quitQuietly(driver) {
  try { await withTimeout(driver.quit(), 15000, 'Sitzung beenden'); } catch { /* App ist evtl. schon zu */ }
}

async function find(driver, css, ms = 15000) {
  const e = await driver.wait(until.elementLocated(By.css(css)), ms, `Element fehlt: ${css}`);
  await driver.wait(until.elementIsVisible(e), ms, `Element nicht sichtbar: ${css}`);
  return e;
}

async function click(driver, css) {
  const e = await find(driver, css);
  await driver.wait(until.elementIsEnabled(e), 15000, `Element nicht bedienbar: ${css}`);
  await e.click();
  return e;
}

async function dialogOpen(driver, id) {
  return driver.executeScript(`return !!document.getElementById(${JSON.stringify(id)})?.open`);
}

async function waitDialog(driver, id, open, ms = 15000) {
  await driver.wait(async () => (await dialogOpen(driver, id)) === open, ms, `Dialog ${id} ist nicht ${open ? 'offen' : 'zu'}`);
}

async function cardFolders(driver) {
  // in einem Schritt lesen: Die Oberfläche zeichnet die Karten zwischendurch neu (sonst "stale element")
  const ids = await driver.executeScript(
    'return [...document.querySelectorAll("#grid article.card")].map((c) => c.dataset.project)');
  return ids.map(leaf).sort();
}

async function waitCards(driver, expected, ms = 20000) {
  const want = JSON.stringify([...expected].sort());
  let got = [];
  const end = Date.now() + ms;
  while (Date.now() < end) {
    got = await cardFolders(driver);
    if (JSON.stringify(got) === want) return;
    await sleep(200);
  }
  assert.deepEqual(got, JSON.parse(want), 'Karten entsprechen nicht dem Scan-Ordner');
}

/** Keine Fehler in der Konsole, keine Fehler-Toasts seit dem Start dieser Sitzung. */
async function expectClean(driver) {
  const rec = await driver.executeScript('return window.__pdE2E');
  assert.ok(rec, 'Test-Hooks fehlen');
  for (const w of rec.warnings) log(`    Hinweis aus der Konsole: ${w}`);
  const infos = rec.toasts.filter((t) => t.kind === 'info').map((t) => t.text);
  if (infos.length) log(`    Info-Toasts: ${infos.join(' | ')}`);
  assert.deepEqual(rec.errors, [], 'Fehler in der Konsole');
  assert.deepEqual(rec.toasts.filter((t) => t.kind !== 'info').map((t) => t.text), [], 'Fehlermeldung (Toast) angezeigt');
}

// ------------------------------------------------------------ Ablauf

const results = [];

async function step(name, fn) {
  const t0 = performance.now();
  try {
    await fn();
    results.push({ name, ok: true });
    log(`  ✔ ${name} (${Math.round(performance.now() - t0)} ms)`);
  } catch (e) {
    results.push({ name, ok: false, error: e });
    log(`  ✘ ${name}\n${String(e && e.stack || e).replace(/^/gm, '      ')}`);
    throw e;
  }
}

async function session(title, fn) {
  log(`\n▶ ${title}`);
  let driver = null;
  try {
    await step('App startet, Oberfläche geladen', async () => { driver = await startApp(); });
    await fn(driver);
  } catch (e) {
    if (driver) {
      try {
        const png = await withTimeout(driver.takeScreenshot(), 10000, 'Bildschirmfoto');
        const file = path.join(OUT, `${title.replace(/[^\w-]+/g, '_')}.png`);
        fs.writeFileSync(file, png, 'base64');
        log(`    Bildschirmfoto: ${file}`);
      } catch { /* App schon zu */ }
      try {
        const rec = await driver.executeScript('return window.__pdE2E');
        if (rec) log(`    Gesammelt: ${JSON.stringify(rec, null, 2).replace(/\n/g, '\n    ')}`);
      } catch { /* egal */ }
    }
    if (!results.length || results[results.length - 1].ok) results.push({ name: title, ok: false, error: e });
  } finally {
    if (driver) await quitQuietly(driver);
    killApp();
    await waitAppGone(10000);
  }
}

/** Startet den Helfer, der das Fenster wie ein Klick auf das X schließt; wartet, bis er bereit ist. */
function startCloser() {
  const child = WIN
    ? spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(HERE, 'close-window.ps1')])
    : spawn('python3', [path.join(HERE, 'close-window.py')]);
  let out = '';
  const exited = new Promise((resolve) => child.on('exit', (code) => resolve({ code, out })));
  child.stderr.on('data', (d) => process.stderr.write(d));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill(); reject(new Error(`Schließ-Helfer meldet sich nicht: ${out}`)); }, 60000);
    child.stdout.on('data', (d) => {
      out += d;
      if (out.includes('ready')) {
        clearTimeout(timer);
        resolve({ go: () => child.stdin.write('go\n'), exited });
      }
    });
    exited.then(({ code }) => {
      clearTimeout(timer);
      if (!out.includes('ready')) reject(new Error(`Schließ-Helfer beendet (Code ${code}): ${out.trim()}`));
    });
  });
}

/** Drückt Strg+Alt+P auf Systemebene (nicht über WebDriver, das ginge nur im Fenster). */
async function pressHotkey() {
  // Windows-CI: Ein Helfer mit Administratorrechten drückt (siehe press-hotkey.ps1)
  const watch = ARG('hotkey-watch');
  if (watch) {
    const answer = path.join(watch, 'pressed');
    fs.rmSync(answer, { force: true });
    fs.writeFileSync(path.join(watch, 'press'), '');
    const end = Date.now() + 15000;
    while (!fs.existsSync(answer)) {
      assert.ok(Date.now() < end, 'Tastendruck-Helfer antwortet nicht');
      await sleep(100);
    }
    log(fs.readFileSync(answer, 'utf8').replace(/^/gm, '    '));
    return;
  }
  const r = WIN
    ? spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(HERE, 'press-hotkey.ps1')], { encoding: 'utf8' })
    : spawnSync('python3', [path.join(HERE, 'press-hotkey.py')], { encoding: 'utf8' });
  if (r.stdout.trim()) log(r.stdout.trim().replace(/^/gm, '    '));
  assert.equal(r.status, 0, `Tastenkürzel nicht gedrückt: ${r.stderr}`);
}

async function main() {
  log(`App:          ${APP}`);
  log(`Datenordner:  ${DATA_DIR}`);
  log(`Scan-Ordner:  ${SCAN}`);
  makeScanFolder();
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  await startTauriDriver();

  // 1. Ersteinrichtung ohne dashboard.json
  await session('Ersteinrichtung', async (driver) => {
    await step('Begrüßungsdialog erscheint (keine dashboard.json)', async () => {
      assert.ok(!fs.existsSync(DATA_FILE), 'dashboard.json existiert schon vor dem ersten Speichern');
      await waitDialog(driver, 'welcomeDialog', true, 20000);
    });
    await step('„Überspringen“ schließt den Dialog und speichert', async () => {
      await click(driver, '#welcomeSkip');
      await waitDialog(driver, 'welcomeDialog', false);
      await waitForData('Leere Scan-Ordner-Liste nach „Überspringen“', (d) => Array.isArray(d.settings?.scanRoots) && d.settings.scanRoots.length === 0);
      await sleep(500);
      assert.equal(await dialogOpen(driver, 'welcomeDialog'), false, 'Begrüßungsdialog erscheint erneut');
    });
    await step('Keine Fehlermeldung, keine Konsolenfehler', () => expectClean(driver));
  });

  // 2. Hauptablauf mit vorbereiteter dashboard.json
  writeDashboard({
    version: 2,
    settings: { scanRoots: [SCAN], manualPaths: [], hiddenPaths: [], categories: [] },
    projects: {},
  });
  await session('Hauptablauf', async (driver) => {
    await step('Karten aus dem Scan-Ordner erscheinen (Oberfläche ↔ Rust über invoke)', async () => {
      await waitCards(driver, PROJECTS);
      assert.equal(await dialogOpen(driver, 'welcomeDialog'), false, 'Begrüßungsdialog trotz vorhandener dashboard.json');
    });
    await step('Neues Projekt anlegen: Ordner existiert danach', async () => {
      await click(driver, '#newProject');
      await waitDialog(driver, 'newDialog', true);
      const input = await find(driver, '#newName');
      await input.sendKeys(NEW_NAME);
      await click(driver, '#newSubmit');
      await waitDialog(driver, 'newDialog', false);
      const dir = path.join(SCAN, NEW_NAME);
      const end = Date.now() + 5000;
      while (!fs.existsSync(dir) && Date.now() < end) await sleep(100);
      assert.ok(fs.statSync(dir).isDirectory(), `Ordner fehlt: ${dir}`);
      await waitCards(driver, [...PROJECTS, NEW_NAME]);
    });
    await step('Panel des neuen Projekts ist offen', async () => {
      await driver.wait(async () => (await (await find(driver, '#panelTitle')).getText()) === NEW_NAME, 10000, 'Panel zeigt nicht das neue Projekt');
    });
    await step('Beschreibung, Status und To-do ändern: steht in dashboard.json', async () => {
      const desc = await find(driver, '#desc');
      await desc.click();
      await desc.sendKeys('Beschreibung aus dem E2E-Test');
      await click(driver, '#segStatus .segment[data-v="aktiv"]');
      const todo = await find(driver, '#todoPanel input[data-act="todo-new"]');
      await todo.sendKeys('Erste Aufgabe', Key.ENTER);
      await click(driver, '#todoPanel input[type="checkbox"][data-act="todo-check-0"]');
      await waitForData('Beschreibung, Status, erledigtes To-do', (d) => {
        const p = projectEntry(d, NEW_NAME);
        return p && p.description === 'Beschreibung aus dem E2E-Test' && p.status === 'aktiv'
          && JSON.stringify(p.todos) === JSON.stringify([{ text: 'Erste Aufgabe', done: true }]);
      });
    });
    await step('Karte zeigt den neuen Status', async () => {
      await click(driver, '#panelClose');
      const sel = `#grid article.card[data-project$=${JSON.stringify(NEW_NAME)}]`;
      const status = await driver.executeScript(`return document.querySelector(${JSON.stringify(sel)})?.dataset.status`);
      assert.equal(status, 'aktiv');
    });
    await step('Keine Fehlermeldung, keine Konsolenfehler', () => expectClean(driver));
  });

  // 3. Speichern beim Schließen: Eingabe und sofort (unter 0,6 s) das Fenster schließen
  await session('Speichern beim Schließen', async (driver) => {
    const text = 'Gespeichert beim Schließen';
    await step('Panel öffnen', async () => {
      await waitCards(driver, [...PROJECTS, NEW_NAME]);
      await click(driver, '#grid article.card[data-project$="Alpha-App"] .card-title');
      await driver.wait(async () => (await (await find(driver, '#panelTitle')).getText()) === 'Alpha-App', 10000);
    });
    await step('Keine Fehlermeldung, keine Konsolenfehler (vor dem Schließen)', () => expectClean(driver));
    await step('Eingabe, Fenster sofort schließen: Eingabe steht in dashboard.json', async () => {
      const closer = await startCloser();
      const desc = await find(driver, '#desc');
      await desc.click();
      await desc.sendKeys(text);
      const t0 = performance.now();
      closer.go();
      const sent = performance.now() - t0;
      const res = await withTimeout(closer.exited, 10000, 'Schließ-Helfer');
      assert.ok(res.out.includes('closed'), `Schließen fehlgeschlagen: ${res.out.trim()}`);
      log(`    Zeit zwischen letzter Eingabe und Schließ-Befehl: ${sent.toFixed(1)} ms`);
      assert.ok(sent < 600, 'Schließen kam nicht innerhalb von 0,6 s nach der Eingabe');
      const gone = await waitAppGone(15000);
      const exitMs = Math.round(performance.now() - t0);
      log(`    App beendet nach ${exitMs} ms`);
      assert.ok(gone, 'App läuft nach dem Schließen weiter');
      // Die Oberfläche meldet sich nach dem Speichern (close_ready); das Zeitlimit in main.rs liegt bei 3 s
      assert.ok(exitMs < 2500, `Fenster schloss erst nach ${exitMs} ms (Zeitlimit statt Rückmeldung der Oberfläche?)`);
      const data = readDashboard();
      const p = projectEntry(data, 'Alpha-App');
      assert.equal(p && p.description, text, `Eingabe vor dem Schließen ging verloren. Gespeichert: ${JSON.stringify(p)}`);
    });
  });

  // 4. Speichern beim Schließen, während im Text eines vorhandenen To-dos getippt wird
  //    (der Text wird sonst erst beim Verlassen des Feldes übernommen, siehe commitPendingEdit in web/js/save.js)
  await session('Speichern beim Schließen (To-do-Text)', async (driver) => {
    const before = 'Aufgabe vor dem Schließen';
    const after = `${before} geändert`;
    await step('Panel öffnen, To-do anlegen', async () => {
      await waitCards(driver, [...PROJECTS, NEW_NAME]);
      await click(driver, '#grid article.card[data-project$="Gamma"] .card-title');
      await driver.wait(async () => (await (await find(driver, '#panelTitle')).getText()) === 'Gamma', 10000);
      const todo = await find(driver, '#todoPanel input[data-act="todo-new"]');
      await todo.sendKeys(before, Key.ENTER);
      await waitForData('Neues To-do', (d) => {
        const p = projectEntry(d, 'Gamma');
        return p && JSON.stringify(p.todos) === JSON.stringify([{ text: before, done: false }]);
      });
    });
    await step('Im To-do-Text tippen, Fenster sofort schließen: Text steht in dashboard.json', async () => {
      const closer = await startCloser();
      const field = await find(driver, '#todoPanel input[data-act="todo-text-0"]');
      await field.click();
      await field.sendKeys(Key.END, ' geändert');
      const t0 = performance.now();
      closer.go();
      const res = await withTimeout(closer.exited, 10000, 'Schließ-Helfer');
      assert.ok(res.out.includes('closed'), `Schließen fehlgeschlagen: ${res.out.trim()}`);
      assert.ok(await waitAppGone(15000), 'App läuft nach dem Schließen weiter');
      const exitMs = Math.round(performance.now() - t0);
      log(`    App beendet nach ${exitMs} ms`);
      assert.ok(exitMs < 2500, `Fenster schloss erst nach ${exitMs} ms (Zeitlimit statt Rückmeldung der Oberfläche?)`);
      const p = projectEntry(readDashboard(), 'Gamma');
      assert.equal(p && p.todos && p.todos[0] && p.todos[0].text, after,
        `To-do-Text vor dem Schließen ging verloren. Gespeichert: ${JSON.stringify(p)}`);
    });
  });

  // 5. Schließen ohne offene Änderungen geht sofort
  await session('Schließen ohne Änderungen', async (driver) => {
    await step('Fenster schließt sofort, dashboard.json unverändert', async () => {
      await waitCards(driver, [...PROJECTS, NEW_NAME]);
      const before = fs.readFileSync(DATA_FILE, 'utf8');
      const closer = await startCloser();
      const t0 = performance.now();
      closer.go();
      const res = await withTimeout(closer.exited, 10000, 'Schließ-Helfer');
      assert.ok(res.out.includes('closed'), `Schließen fehlgeschlagen: ${res.out.trim()}`);
      assert.ok(await waitAppGone(15000), 'App läuft nach dem Schließen weiter');
      const exitMs = Math.round(performance.now() - t0);
      log(`    App beendet nach ${exitMs} ms`);
      assert.ok(exitMs < 2500, `Schließen dauerte ${exitMs} ms`);
      assert.equal(fs.readFileSync(DATA_FILE, 'utf8'), before, 'dashboard.json wurde beim Schließen ohne Änderungen verändert');
    });
  });

  // 6. Tastenkürzel von überall und Weiterlaufen im Hintergrund
  await session('Tastenkürzel und Hintergrund', async (driver) => {
    await step('In den Einstellungen einschalten', async () => {
      await waitCards(driver, [...PROJECTS, NEW_NAME]);
      await click(driver, '#openSettings');
      await waitDialog(driver, 'settingsDialog', true);
      await driver.executeScript(`const s = document.getElementById('hotkeySelect');
        s.value = 'Ctrl+Alt+P'; s.dispatchEvent(new Event('change'));`);
      await driver.wait(async () => driver.executeScript('return !document.getElementById("quitApp").hidden'), 10000, 'Kürzel nicht eingerichtet');
      assert.equal(await driver.executeScript('return document.getElementById("hotkeyError").textContent'), '');
      await driver.executeScript('document.getElementById("settingsDialog").close()');
    });
    await step('Fenster schließen: Programm läuft weiter', async () => {
      const closer = await startCloser();
      closer.go();
      const res = await withTimeout(closer.exited, 10000, 'Schließ-Helfer');
      assert.ok(res.out.includes('closed'), `Schließen fehlgeschlagen: ${res.out.trim()}`);
      assert.equal(await waitAppGone(4000), false, 'App hat sich beendet');
    });
    await step('Strg+Alt+P holt das Fenster mit dem Schnellöffner zurück', async () => {
      await pressHotkey();
      await waitDialog(driver, 'quickDialog', true, 10000);
      const names = await driver.executeScript('return [...document.querySelectorAll(".quick-name")].map((x) => x.textContent)');
      assert.deepEqual([...names].sort(), [...PROJECTS, NEW_NAME].sort());
    });
    await step('Keine Fehlermeldung, keine Konsolenfehler', () => expectClean(driver));
    await step('„ProjectDeck beenden“ beendet', async () => {
      await driver.executeScript('localStorage.removeItem("projektDashboard.hotkey"); setTimeout(() => document.getElementById("quitApp").click(), 200)');
      assert.ok(await waitAppGone(15000), 'App läuft nach dem Beenden weiter');
    });
  });

  stopTauriDriver();

  const logFile = path.join(DATA_DIR, 'server.log');
  if (fs.existsSync(logFile)) {
    log('\nProtokoll der App (server.log):');
    log(fs.readFileSync(logFile, 'utf8').replace(/^/gm, '  '));
  }
  const failed = results.filter((r) => !r.ok);
  log(`\n${results.length - failed.length} von ${results.length} Schritten bestanden.`);
  if (failed.length) {
    log('Fehlgeschlagen:');
    for (const f of failed) log(`  - ${f.name}`);
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
}).finally(() => {
  stopTauriDriver();
  fs.rmSync(TMP, { recursive: true, force: true });
});
