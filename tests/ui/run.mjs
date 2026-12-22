// Führt die Oberflächentests (tests/ui/index.html) in Chrome ohne Fenster aus. Für die CI; braucht `npm ci` in
// tests/e2e (selenium-webdriver) und ein installiertes Chrome.
// Aufruf: node tests/ui/run.mjs

import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const require = createRequire(path.join(ROOT, 'tests', 'e2e', 'package.json'));
const { Builder } = require('selenium-webdriver');
const chrome = require('selenium-webdriver/chrome');

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.ico': 'image/x-icon' };
const server = http.createServer((req, res) => {
  let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.join(ROOT, rel);
  const allowed = [path.join(ROOT, 'web'), HERE].some((d) => file.startsWith(d + path.sep));
  if (!allowed || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(fs.readFileSync(file));
});
await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });

const options = new chrome.Options().addArguments('--headless=new', '--window-size=1300,900', '--lang=de');
const driver = await new Builder().forBrowser('chrome').setChromeOptions(options).build();
let results = null;
try {
  await driver.get(`http://127.0.0.1:${server.address().port}/tests/ui/`);
  results = await driver.wait(() => driver.executeScript('return window.__results || null'), 180000, 'Tests werden nicht fertig');
} finally {
  await driver.quit();
  server.close();
}

const failed = results.filter((r) => r.error);
for (const r of results) console.log(r.error ? `FEHLER  ${r.name}\n        ${r.error.replaceAll('\n', '\n        ')}` : `ok      ${r.name}`);
console.log(`\n${results.length - failed.length} von ${results.length} bestanden.`);
process.exit(failed.length || !results.length ? 1 : 0);
