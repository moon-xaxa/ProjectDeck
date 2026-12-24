// Gerüst der Oberflächentests: Jeder Fall bekommt die echte Oberfläche (web/) in einem frischen iframe.
// Statt Rust antwortet der Schein-Server aus web/demo.js; über `backend` lassen sich Antworten verzögern,
// verändern oder durch Fehler ersetzen. Echte Daten sind nie beteiligt.
//
// Ansehen:     einen beliebigen Webserver im Projektordner starten und /tests/ui/ öffnen (?nur=Text filtert)
// In der CI:   node tests/ui/run.mjs
'use strict';

const CASES = [];
// eslint-disable-next-line no-unused-vars
const test = (name, options, fn) => CASES.push(fn ? { name, options, fn } : { name, options: {}, fn: options });
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

function check(condition, message) {
  if (!condition) throw new Error(message);
}

// eslint-disable-next-line no-unused-vars
function same(actual, expected, message) {
  const [a, b] = [JSON.stringify(actual), JSON.stringify(expected)];
  if (a !== b) throw new Error(`${message}\n  erwartet: ${b}\n  bekommen: ${a}`);
}

// Fehler, wie ihn das Rust-Backend an die Oberfläche gibt
const fault = (code, params = {}) => ({ error: code, code, params });

// Nachbau der Tauri-Schnittstelle für ein Fenster
function createBackend(options) {
  const b = {
    calls: [],             // beantwortete Aufrufe: 'PUT /api/project', 'close_ready' …
    saved: [],             // Inhalte erfolgreicher PUT /api/project
    delay: () => 0,        // (Aufruf, Inhalt) -> Millisekunden
    fail: () => null,      // (Aufruf, Inhalt) -> Fehler oder null
    change: (key, data) => data,
    send: (key, body) => body,      // Inhalt, den der Schein-Server bekommt
    update: null,
    platform: null,        // z. B. 'MacIntel': Oberfläche wie auf diesem System
    listeners: {},
    ...options,
  };
  b.count = (key) => b.calls.filter((c) => c === key).length;
  b.closeWindow = () => b.listeners['projectdeck://close-requested']({});
  b.attach = (win) => {
    if (b.platform) {
      Object.defineProperty(win.navigator, 'userAgentData', { value: undefined });
      Object.defineProperty(win.navigator, 'platform', { value: b.platform });
    }
    const demo = win.DashboardDemo.create('de');
    win.DashboardDemo = null;
    const invoke = async (command, args = {}) => {
      const key = command === 'api' ? `${args.method} ${args.path.split('?')[0]}` : command;
      const wait = b.delay(key, args.body);
      // Antwort entsteht vor der Wartezeit, wie bei einem langsamen Lesen im Backend
      let result = null;
      const error = b.fail(key, args.body, args);
      if (!error && command === 'api') {
        try {
          if (key === 'POST /api/open-data') result = { ok: true };
          else result = b.change(key, await demo.handle(args.method, args.path, b.send(key, args.body)));
        } catch (e) {
          if (!e.code) throw e;
          throw fault(e.code, e.params);
        }
      }
      if (!error && command === 'update_check') result = b.update;
      if (wait) await sleep(wait);
      b.calls.push(key);
      if (error) throw error;
      if (key === 'PUT /api/project') b.saved.push(args.body);
      return result;
    };
    win.__TAURI__ = {
      core: { invoke },
      app: { getVersion: async () => '1.2.3' },
      event: { listen: async (name, fn) => { b.listeners[name] = fn; } },
    };
  };
  return b;
}

// Bedienung wie mit Maus und Tastatur
class Page {
  constructor(frame, backend) {
    this.win = frame.contentWindow;
    this.doc = frame.contentDocument;
    this.backend = backend;
  }

  $(selector) { return this.doc.querySelector(selector); }
  $$(selector) { return [...this.doc.querySelectorAll(selector)]; }

  async until(fn, what, ms = 3000) {
    const end = Date.now() + ms;
    for (;;) {
      const v = fn();
      if (v) return v;
      if (Date.now() > end) throw new Error(`Zeit abgelaufen: ${what}`);
      await sleep(15);
    }
  }

  card(name) { return this.$$('#grid .card').find((c) => c.querySelector('.card-title').textContent === name) || null; }
  project(name) { return this.card(name).dataset.project; }
  toasts() { return this.$$('.toast').map((x) => x.textContent); }

  // Taste drücken: Der Fokus verlässt das bisherige Feld, dessen change-Ereignis läuft
  press(el) {
    const o = { bubbles: true, cancelable: true, button: 0, buttons: 1, pointerId: 1, isPrimary: true, view: this.win };
    el.dispatchEvent(new this.win.PointerEvent('pointerdown', o));
    if (!el.dispatchEvent(new this.win.MouseEvent('mousedown', o))) return;
    const target = el.closest('button, input, select, textarea, a[href]');
    if (target) target.focus();
    else if (this.doc.activeElement !== this.doc.body) this.doc.activeElement.blur();
  }

  // Loslassen: Ein Klick entsteht nur, wenn es das Element noch gibt
  release(el) {
    const o = { bubbles: true, cancelable: true, button: 0, buttons: 0, pointerId: 1, isPrimary: true, view: this.win };
    const target = el.isConnected ? el : this.doc.body;
    target.dispatchEvent(new this.win.PointerEvent('pointerup', o));
    target.dispatchEvent(new this.win.MouseEvent('mouseup', o));
    if (el.isConnected) el.click();
  }

  // hold: so lange bleibt die Maustaste gedrückt
  async click(target, hold = 0) {
    const el = typeof target === 'string' ? this.$(target) : target;
    check(el, `Nicht gefunden: ${target}`);
    this.press(el);
    if (hold) await sleep(hold);
    this.release(el);
    await sleep(0);
  }

  // Text ersetzen wie beim Tippen (löst input aus und später von selbst change)
  type(target, text) {
    const el = typeof target === 'string' ? this.$(target) : target;
    el.focus();
    el.select();
    this.doc.execCommand(text ? 'insertText' : 'delete', false, text);
  }

  key(key, options = {}) {
    const el = this.doc.activeElement;
    el.dispatchEvent(new this.win.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options }));
  }

  async open(name) {
    await this.click(this.card(name).querySelector('.card-title'));
    await this.until(() => this.$('#panel.open'), 'Panel offen');
  }

  button(container, text) {
    const b = this.$$(`${container} button`).find((x) => x.textContent.trim() === text);
    check(b, `Kein Knopf „${text}“ in ${container}`);
    return b;
  }

  dialog(id) { return this.$(`#${id}`).open; }
}

let markup = '';
async function start(options) {
  markup ||= await (await fetch('../../web/index.html')).text();
  localStorage.clear();
  localStorage.setItem('projektDashboard.lang', 'de');
  const backend = createBackend(options);
  window.attachBackend = backend.attach;
  const frame = document.createElement('iframe');
  const base = new URL('../../web/', location.href).href;
  frame.srcdoc = markup
    .replace('<head>', `<head><base href="${base}">`)
    .replace('<script type="module" src="app.js">', '<script>parent.attachBackend(window);</script><script type="module" src="app.js">');
  document.getElementById('stage').replaceChildren(frame);
  await new Promise((resolve) => { frame.onload = resolve; });
  const page = new Page(frame, backend);
  page.errors = [];
  page.win.addEventListener('error', (e) => page.errors.push(e.message));
  page.win.addEventListener('unhandledrejection', (e) => page.errors.push(`unbehandelt: ${(e.reason && e.reason.message) || JSON.stringify(e.reason)}`));
  await page.until(() => page.$('#grid .card') || page.dialog('welcomeDialog'), 'Karten geladen');
  return page;
}

window.addEventListener('load', async () => {
  const only = new URLSearchParams(location.search).get('nur');
  const results = [];
  for (const c of CASES.filter((x) => !only || x.name.includes(only))) {
    let error = '';
    try {
      const page = await start(c.options);
      await c.fn(page, page.backend);
      if (page.errors.length) error = page.errors.join('\n');
    } catch (e) {
      error = (e && e.message) || String(e);
    }
    results.push({ name: c.name, error });
    const li = document.createElement('li');
    li.className = error ? 'fail' : 'ok';
    li.textContent = error ? `${c.name}\n${error}` : c.name;
    document.getElementById('out').appendChild(li);
  }
  const failed = results.filter((r) => r.error).length;
  document.getElementById('sum').textContent = `${results.length - failed} von ${results.length} bestanden`;
  window.__results = results;
});
