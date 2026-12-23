/* ProjectDeck – Frontend (Vanilla JS, ohne Abhängigkeiten).
   Nutzerdaten werden ausschließlich per textContent / DOM-Knoten gesetzt (kein innerHTML). */
'use strict';

(() => {
  // ------------------------------------------------------------ Konstanten
  const STATUS_KEYS = ['idee', 'aktiv', 'pausiert', 'fertig'];
  const PRIO_KEYS = ['hoch', 'mittel', 'niedrig'];
  const START_KEYS = ['none', 'file', 'url'];
  const PRIO_RANK = { hoch: 0, mittel: 1, niedrig: 2 };
  const SORTS = ['deadline', 'priority', 'modified', 'name', 'category'];
  const FILTERS = ['alle', 'idee', 'aktiv', 'pausiert', 'fertig'];
  const CAT_ALL = '__alle';
  const CAT_NONE = '__ohne';
  const CAT_NEW = '__neu';
  const CAT_TODAY = '__heute';   // Seite „Heute“ statt der Karten
  // Schlüssel stammen aus der Zeit vor der Umbenennung in ProjectDeck; bleiben, damit Einstellungen erhalten bleiben
  const LS_KEY = 'projektDashboard.view.v2';
  const LANG_KEY = 'projektDashboard.lang';   // 'auto', 'de' oder 'en'
  const HOTKEY_KEY = 'projektDashboard.hotkey';   // '' = aus, sonst einer aus HOTKEYS
  const HOTKEYS = ['Ctrl+Alt+P', 'Ctrl+Alt+O', 'Ctrl+Alt+Space', 'Ctrl+Shift+Space'];
  const QUICK_MAX = 8;         // so viele Treffer zeigt der Schnellöffner
  const SOON_DAYS = 7;         // „Demnächst“ auf der Seite „Heute“
  const URL_RE = /^(https?:\/\/\S+|file:[^\r\n\t]+)$/i;
  const MAX_LINKS = 30;
  const MAX_TODOS = 200;
  const MAX_TODO_LEN = 300;
  const MAX_DESC = 200;
  const SAVE_DELAY = 600;
  const RETRY_DELAY = 5000;    // nach einem Speicherfehler erneut versuchen, dann immer seltener
  const RETRY_MAX = 60000;
  const CLOSE_WAIT = 10000;    // so lange wartet das Fenster beim Schließen auf das Speichern, danach Rückfrage
  const TYPE_DELAY = 200;      // Karten beim Tippen erst nach dieser Pause neu zeichnen
  const UNDO_TIME = 8000;      // so lange lässt sich ein gelöschtes To-do oder ein Link zurückholen
  const DAY = 86400000;

  const ICONS = {
    calendar: ['M8 3v3M16 3v3M4 9h16', 'M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z'],
    clock: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 7.5V12l3 2'],
    folder: ['M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h7.5A2.5 2.5 0 0 1 21 9.5v7a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 16.5z'],
    code: ['m8.5 8-4 4 4 4', 'm15.5 8 4 4-4 4'],
    play: ['M7 5.5v13a.8.8 0 0 0 1.2.7l10.4-6.5a.8.8 0 0 0 0-1.4L8.2 4.8A.8.8 0 0 0 7 5.5z'],
    close: ['M6 6l12 12M18 6 6 18'],
    path: ['M4 6h16M4 12h10M4 18h6'],
    relocate: ['M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h7.5A2.5 2.5 0 0 1 21 9.5v7a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 16.5z', 'M10 13h6m-2.5-2.5L16 13l-2.5 2.5'],
    remove: ['M5 12h14'],
    todo: ['M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z', 'm8.5 12 2.5 2.5 4.5-5'],
    chevron: ['m9 6 6 6-6 6'],
    pin: ['M9 4h6l-1 6 3 3v2H7v-2l3-3z', 'M12 15v5'],
  };

  // ------------------------------------------------------------ Betriebssystem
  // Steuert Beispielpfade, Tastenkürzel und die Regeln für Ordnernamen.
  const PLATFORM = (() => {
    const p = ((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || navigator.userAgent || '').toLowerCase();
    if (/mac|iphone|ipad/.test(p)) return 'mac';
    if (/linux|x11|bsd/.test(p)) return 'linux';
    return 'win';
  })();
  document.documentElement.dataset.platform = PLATFORM;

  // ------------------------------------------------------------ Sprache
  // Texte stehen in i18n/de.js und i18n/en.js. Fehlt ein Text im Englischen, wird der deutsche genommen.
  // Ein Schlüssel "text@mac" bzw. "text@linux" ersetzt "text" auf diesem System.
  const DICTS = window.I18N || {};
  let lang = 'de';
  let fmtDate, fmtDateTime, fmtNum, rtf, collator;

  function langPref() {
    try {
      const v = localStorage.getItem(LANG_KEY);
      return v === 'de' || v === 'en' ? v : 'auto';
    } catch {
      return 'auto';
    }
  }

  function resolveLang(pref) {
    if (pref === 'de' || pref === 'en') return pref;
    const langs = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || ''];
    for (const l of langs) {
      const code = String(l).toLowerCase().slice(0, 2);
      if (code === 'de' || code === 'en') return code;
    }
    return 'en';
  }

  function setupLang() {
    lang = resolveLang(langPref());
    const locale = lang === 'de' ? 'de-DE' : 'en-GB';
    fmtDate = new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit', year: 'numeric' });
    fmtDateTime = new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    fmtNum = new Intl.NumberFormat(locale);
    rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto', style: 'short' });
    collator = new Intl.Collator(lang, { sensitivity: 'base', numeric: true });
  }

  // t('schluessel', { name: … }): Text in der aktuellen Sprache, {name} wird ersetzt
  function t(key, vars = {}) {
    const d = DICTS[lang] || {};
    const f = DICTS.de || {};
    const pk = `${key}@${PLATFORM}`;
    let v = d[pk] !== undefined ? d[pk] : d[key];
    if (v === undefined) v = f[pk] !== undefined ? f[pk] : f[key];
    if (v === undefined) return key;
    if (typeof v === 'function') return v(vars);
    return v.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  }

  // Feste Texte in index.html (data-i18n, data-i18n-ph, data-i18n-title, data-i18n-aria)
  function applyStaticTexts() {
    document.documentElement.lang = lang;
    for (const n of document.querySelectorAll('[data-i18n]')) n.textContent = t(n.dataset.i18n);
    for (const n of document.querySelectorAll('[data-i18n-ph]')) n.placeholder = t(n.dataset.i18nPh);
    for (const n of document.querySelectorAll('[data-i18n-title]')) n.title = t(n.dataset.i18nTitle);
    $('search').setAttribute('aria-keyshortcuts', PLATFORM === 'mac' ? '/ Meta+K' : '/ Control+K');
    for (const n of document.querySelectorAll('[data-i18n-aria]')) n.setAttribute('aria-label', t(n.dataset.i18nAria));
  }

  function hasText(key) {
    return (DICTS[lang] || {})[key] !== undefined || (DICTS.de || {})[key] !== undefined;
  }

  // Fehler vom Server/Rust: { error, code?, params? }. Bekannter Code -> übersetzt, sonst der mitgeschickte Text.
  function errorText(data, status) {
    if (data && data.code && hasText(`err.${data.code}`)) return t(`err.${data.code}`, data.params || {});
    return (data && data.error) || t('err.http', { status });
  }

  const statusLabel = (v) => (STATUS_KEYS.includes(v) ? t(`status.${v}`) : v);
  const prioLabel = (v) => (PRIO_KEYS.includes(v) ? t(`prio.${v}`) : v);

  setupLang();

  // ------------------------------------------------------------ Zustand
  const state = {
    projects: [],
    settings: { scanRoots: [], manualPaths: [], hiddenPaths: [], categories: [], palette: [] },
    warnings: [],
    loaded: false,
    view: loadView(),
    current: null,      // id (Pfad) des Projekts im Detail-Panel
    draft: null,        // bearbeitete Metadaten (ohne Startziel)
    startType: 'none',  // Auswahl im Panel
    saveTimer: null,
    saveChain: Promise.resolve(),   // alle Änderungen laufen hier nacheinander, siehe enqueue()
    unsaved: new Map(),        // Projekt-ID -> Felder, die noch nicht gespeichert sind (überstehen Fehler und Neuladen)
    rejected: new Set(),       // Projekte, deren letzte Änderung abgelehnt wurde (z. B. ungültiger Wert)
    lost: new Set(),           // Projekte mit ungespeicherten Änderungen, die nicht mehr in der Liste sind
    retryTimer: null,
    retryDelay: RETRY_DELAY,
    saveTrouble: false,        // Speichern klappt gerade nicht (Meldung ist schon da)
    loadSeq: 0,
    loading: Promise.resolve(),
    confirmBusy: false,        // bestätigte Aktion läuft, Dialog bleibt so lange offen
    orphans: null,             // Angaben ohne Ordner (Einstellungen)
    lastFocus: null,
    lastLoad: 0,
    confirmAction: null,
    catDialogDone: null,
    todoOpen: new Set(),       // Karten mit aufgeklappter To-do-Liste (Projekt-IDs)
    todoDoneOpen: new Set(),   // Projekte mit aufgeklapptem Bereich „Erledigt“
    todoInput: {},             // angefangene Eingaben im Feld „Neue Aufgabe“ (überstehen das Neuzeichnen)
    todoDue: {},               // schon gewähltes Datum dazu
    linkInput: {},             // angefangene Links je Projekt (überstehen das Schließen des Panels)
    undo: [],                  // rückgängig machbare Löschungen, neueste zuletzt
    quick: null,               // offener Schnellöffner: { ids, at, hide }
    lastInput: 0,              // Zeitpunkt des letzten Tastendrucks (Update-Frage wartet, solange getippt wird)
  };

  // ------------------------------------------------------------ DOM-Helfer
  const $ = (id) => document.getElementById(id);

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }

  function icon(name) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    for (const d of ICONS[name]) {
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('d', d);
      svg.appendChild(p);
    }
    return svg;
  }

  function option(value, label) {
    const o = el('option', null, label);
    o.value = value;
    return o;
  }

  // ------------------------------------------------------------ Ansicht merken
  // Ohne den Suchtext: Nach einem Neustart sähe es sonst so aus, als fehlten Projekte.
  function loadView() {
    const def = { search: '', status: 'alle', sort: 'deadline', cat: CAT_ALL, group: false, showHidden: false };
    try {
      const v = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
      return {
        search: def.search,
        status: FILTERS.includes(v.status) ? v.status : def.status,
        sort: SORTS.includes(v.sort) ? v.sort : def.sort,
        cat: typeof v.cat === 'string' && v.cat ? v.cat : def.cat,
        group: typeof v.group === 'boolean' ? v.group : def.group,
        showHidden: typeof v.showHidden === 'boolean' ? v.showHidden : def.showHidden,
      };
    } catch {
      return def;
    }
  }

  function saveView() {
    const { search, ...view } = state.view;
    try { localStorage.setItem(LS_KEY, JSON.stringify(view)); } catch { /* egal */ }
  }

  // ------------------------------------------------------------ API
  // In der Tauri-App gehen alle Anfragen an den Rust-Befehl "api" (gleiche Pfade wie beim PowerShell-Server),
  // sonst per fetch an den lokalen Server. Fehler kommen in beiden Fällen als Error mit lesbarer Meldung.
  const TAURI = (window.__TAURI__ && window.__TAURI__.core) || null;
  // Demo-Modus (web/demo.js): erfundene Projekte, alles bleibt im Browser
  const DEMO = (!TAURI && window.DashboardDemo) ? window.DashboardDemo.create(resolveLang(langPref())) : null;

  // e.code: Code vom Backend bzw. 'unreachable'
  function apiError(data, status) {
    const e = new Error(errorText(data, status));
    e.code = (data && data.code) || '';
    return e;
  }

  function unreachable(message) {
    const e = new Error(message || t('err.unreachable'));
    e.code = 'unreachable';
    return e;
  }

  // Geht vorbei (Datei gesperrt, Platte voll, Server weg): erneut versuchen lohnt sich
  function isTransient(e) {
    return !e.code || ['unreachable', 'internal', 'data_unreadable'].includes(e.code);
  }

  async function api(method, path, body) {
    if (DEMO) {
      try {
        return await DEMO.handle(method, path, body === undefined ? null : JSON.parse(JSON.stringify(body)));
      } catch (e) {
        if (e && e.code) throw apiError({ code: e.code, params: e.params }, e.status);
        throw e;
      }
    }
    if (TAURI) {
      try {
        return await TAURI.invoke('api', { method, path, body: body === undefined ? null : body });
      } catch (e) {
        if (e && typeof e === 'object' && (e.code || e.error)) throw apiError(e, 0);
        throw unreachable(typeof e === 'string' ? e : '');
      }
    }
    const opt = { method, headers: {}, cache: 'no-store' };
    if (body !== undefined) {
      opt.headers['Content-Type'] = 'application/json';
      opt.body = JSON.stringify(body);
    }
    let res;
    try {
      res = await fetch(path, opt);
    } catch {
      throw unreachable();
    }
    let data = null;
    try { data = await res.json(); } catch { /* keine JSON-Antwort */ }
    if (!res.ok) throw apiError(data, res.status);
    return data;
  }

  // Jede Änderung geht hier durch: Eine läuft nach der anderen, load() wartet darauf und das Schließen auch.
  // In fn nicht auf load() oder ein weiteres enqueue() warten, das würde sich gegenseitig blockieren.
  function enqueue(fn) {
    const p = state.saveChain.then(fn);
    state.saveChain = p.then(() => {}, () => {});
    return p;
  }

  // ------------------------------------------------------------ Neuzeichnen, solange die Maustaste gedrückt ist
  // Drücken verlässt ein Feld und speichert es. Würde die Liste vor dem Loslassen neu aufgebaut, ginge der Klick
  // verloren: Der gedrückte Knopf wäre weg. Deshalb wartet das Neuzeichnen bis nach dem Klick.
  let pointerDown = false;
  const waiting = new Set();

  // true: jetzt nicht zeichnen, wird nachgeholt
  function postponed(fn) {
    if (!pointerDown) { waiting.delete(fn); return false; }
    waiting.add(fn);
    return true;
  }

  function pointerReleased() {
    if (!pointerDown) return;
    pointerDown = false;
    // Der Klick kommt gleich nach dem Loslassen, also noch vor dem Nachholen
    setTimeout(() => { for (const fn of [...waiting]) fn(); }, 0);
  }

  function watchPointer() {
    document.addEventListener('pointerdown', (e) => {
      // Auswahllisten öffnen ein eigenes Fenster; das Loslassen kommt dort hier nicht an
      if (e.button === 0 && !e.target.closest('select')) pointerDown = true;
    }, true);
    for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, pointerReleased, true);
    // Außerhalb losgelassen
    document.addEventListener('pointermove', (e) => { if (!(e.buttons & 1)) pointerReleased(); }, true);
    window.addEventListener('blur', pointerReleased);
  }

  // ------------------------------------------------------------ Suche: Normalisieren & Hervorheben
  // Groß/klein und Umlaute egal: "kuche" findet "Küchenplaner"
  function fold(s) {
    return String(s || '').toLocaleLowerCase('de').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss');
  }

  function searchTerms() {
    return fold(state.view.search).split(/\s+/).filter(Boolean);
  }

  // Gefalteter Text plus Zuordnung jeder Position zum Originaltext
  function foldMap(text) {
    let folded = '';
    const starts = [];
    const ends = [];
    let i = 0;
    for (const ch of text) {
      const f = fold(ch);
      for (let k = 0; k < f.length; k++) { starts.push(i); ends.push(i + ch.length); }
      folded += f;
      i += ch.length;
    }
    return { folded, starts, ends };
  }

  // Liefert einen Knoten mit <mark> um alle Treffer (DOM-Knoten, kein innerHTML)
  function highlight(text, terms) {
    text = String(text || '');
    if (!terms.length || !text) return document.createTextNode(text);
    const { folded, starts, ends } = foldMap(text);
    const ranges = [];
    for (const term of terms) {
      let idx = folded.indexOf(term);
      while (idx !== -1) {
        ranges.push([starts[idx], ends[idx + term.length - 1]]);
        idx = folded.indexOf(term, idx + term.length);
      }
    }
    if (!ranges.length) return document.createTextNode(text);
    ranges.sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const r of ranges) {
      const last = merged[merged.length - 1];
      if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
      else merged.push([r[0], r[1]]);
    }
    const frag = document.createDocumentFragment();
    let pos = 0;
    for (const [a, b] of merged) {
      if (a > pos) frag.appendChild(document.createTextNode(text.slice(pos, a)));
      frag.appendChild(el('mark', null, text.slice(a, b)));
      pos = b;
    }
    if (pos < text.length) frag.appendChild(document.createTextNode(text.slice(pos)));
    return frag;
  }

  // Alle Wörter müssen vorkommen (in beliebigen Feldern). Treffer im Namen zählen am meisten.
  function matchScore(p, terms) {
    if (!terms.length) return 0;
    const name = fold(p.name);
    const desc = fold(p.description);
    const rest = fold([p.category || '', p.notes, p.path, ...(p.links || []).flatMap((l) => [l.title, l.url]),
      ...(p.todos || []).map((x) => x.text)].join('\n'));
    let score = 0;
    for (const term of terms) {
      if (name.includes(term)) score += 100;
      else if (desc.includes(term)) score += 10;
      else if (rest.includes(term)) score += 1;
      else return -1;
    }
    return score;
  }

  // ------------------------------------------------------------ Datum & Zeit
  function parseYMD(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
    return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
  }

  function deadlineInfo(deadline, status) {
    const d = parseYMD(deadline);
    if (!d) return null;
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const diff = Math.round((d - today) / DAY);
    // Fertige Projekte: nur das Datum, kein „überfällig“ oder „noch 3 Tage“
    if (status === 'fertig') return { text: '', cls: 'done', date: fmtDate.format(d), diff };
    let text, cls = '';
    if (diff < 0) {
      const n = -diff;
      text = t('deadline.overdue', { n });
      cls = 'overdue';
    } else if (diff === 0) {
      text = t('deadline.today'); cls = 'soon';
    } else if (diff === 1) {
      text = t('deadline.tomorrow'); cls = 'soon';
    } else {
      text = t('deadline.left', { n: diff });
      if (diff <= 3) cls = 'soon';
    }
    return { text, cls, date: fmtDate.format(d), diff };
  }

  function relTime(iso) {
    const ms = Date.parse(iso);
    if (Number.isNaN(ms)) return '–';
    const sec = Math.round((ms - Date.now()) / 1000);
    const abs = Math.abs(sec);
    if (abs < 45) return t('time.justNow');
    if (abs < 3600) return rtf.format(Math.round(sec / 60), 'minute');
    if (abs < 86400) return rtf.format(Math.round(sec / 3600), 'hour');
    if (abs < 86400 * 30) return rtf.format(Math.round(sec / 86400), 'day');
    if (abs < 86400 * 365) return rtf.format(Math.round(sec / (86400 * 30)), 'month');
    return rtf.format(Math.round(sec / (86400 * 365)), 'year');
  }

  function modifiedText(p) {
    return p.lastModifiedPending ? '…' : relTime(p.lastModified);
  }

  function modifiedTooltip(p) {
    if (p.lastModifiedPending) return t('mod.pending');
    const ms = Date.parse(p.lastModified);
    const when = Number.isNaN(ms) ? '–' : fmtDateTime.format(new Date(ms));
    let s = `${when} · ${p.lastModifiedFile || t('mod.empty')}`;
    if (p.lastModifiedPartial) s += ` · ${t('mod.partial')}`;
    return s;
  }

  // ------------------------------------------------------------ Toasts & Banner
  function toast(message, kind = 'error', ms = 4500) {
    const box = el('div', kind === 'info' ? 'toast info' : 'toast', message);
    const wrap = $('toasts');
    wrap.appendChild(box);
    raiseToasts(wrap);
    setTimeout(() => {
      box.remove();
      if (!wrap.children.length && wrap.hidePopover && wrap.matches(':popover-open')) wrap.hidePopover();
    }, ms);
    return box;
  }

  // Meldung mit Knopf „Rückgängig“ (auch Strg+Z, siehe bind). restore macht die Löschung im Projekt id rückgängig.
  function undoToast(id, message, restore) {
    const box = toast('', 'info', UNDO_TIME);
    const btn = el('button', 'btn btn-small', t('common.undo'));
    btn.type = 'button';
    btn.title = t('common.undoTitle');
    const entry = {
      id,
      run() {
        const now = entry.id;      // kann sich ändern, wenn der Ordner umbenannt wird
        const hadFocus = document.activeElement === btn;
        drop();
        box.remove();
        if (findProject(now)) restore(now);
        // Der Knopf ist weg: Fokus zurück zur Karte
        const title = hadFocus && document.querySelector(`#grid [data-id="${CSS.escape(now)}"][data-act="open"]`);
        if (title) title.focus({ preventScroll: true });
      },
    };
    const drop = () => { state.undo = state.undo.filter((x) => x !== entry); };
    btn.addEventListener('mousedown', (e) => e.preventDefault());   // Fokus bleibt, wo er war
    btn.addEventListener('click', () => entry.run());
    box.classList.add('has-action');
    box.append(el('span', 'toast-text', message), btn);
    state.undo.push(entry);
    setTimeout(drop, UNDO_TIME);
  }

  // Gelöschte Einträge ([Eintrag, frühere Stelle], aufsteigend) wieder einsortieren
  function reinsert(list, removed) {
    const out = [...list];
    for (const [item, i] of removed) out.splice(Math.min(i, out.length), 0, item);
    return out;
  }

  // Offene Dialoge liegen in der obersten Ebene des Browsers und würden Meldungen verdecken (z-index hilft nicht).
  // Als Popover kommen die Meldungen auch dorthin; erneut geöffnet liegen sie über später geöffneten Dialogen.
  function raiseToasts(wrap) {
    if (!wrap.showPopover) return;      // ältere WebViews: wie bisher
    if (wrap.matches(':popover-open')) wrap.hidePopover();
    wrap.showPopover();
  }

  let failedBeats = 0;
  function setConnected(ok) {
    if (DEMO) return;      // Demo braucht keinen Server; Heartbeats halten nur einen lokalen Server wach
    failedBeats = ok ? 0 : failedBeats + 1;
    $('banner').hidden = failedBeats < 2;
  }

  // ------------------------------------------------------------ Kategorien
  function categories() { return state.settings.categories || []; }
  function palette() { return state.settings.palette && state.settings.palette.length ? state.settings.palette : ['#e0a84f']; }

  function catColor(name) {
    const c = categories().find((x) => x.name === name);
    return c ? c.color : null;
  }

  function catIndex(name) {
    if (!name) return 1e6;
    const i = categories().findIndex((x) => x.name === name);
    return i < 0 ? 1e5 : i;
  }

  function nextFreeColor() {
    const used = new Set(categories().map((c) => c.color));
    return palette().find((c) => !used.has(c)) || palette()[categories().length % palette().length];
  }

  function buildSwatches(container, selected, onPick, small = false) {
    container.classList.toggle('small', small);
    const buttons = palette().map((c, i) => {
      const b = el('button', 'swatch');
      b.type = 'button';
      b.style.setProperty('--c', c);
      b.dataset.color = c;
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-label', t('cat.swatch', { n: i + 1 }));
      b.setAttribute('aria-checked', String(c === selected));
      b.tabIndex = c === selected ? 0 : -1;
      b.addEventListener('click', () => pick(c));
      return b;
    });
    if (!buttons.some((b) => b.tabIndex === 0) && buttons[0]) buttons[0].tabIndex = 0;
    function pick(c, focus) {
      for (const b of buttons) {
        const on = b.dataset.color === c;
        b.setAttribute('aria-checked', String(on));
        b.tabIndex = on ? 0 : -1;
        if (on && focus) b.focus();
      }
      onPick(c);
    }
    container.onkeydown = (e) => {
      const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
      if (!(e.key in keys)) return;
      e.preventDefault();
      let idx = buttons.findIndex((b) => b.getAttribute('aria-checked') === 'true');
      if (idx < 0) idx = 0;
      pick(buttons[(idx + keys[e.key] + buttons.length) % buttons.length].dataset.color, true);
    };
    container.replaceChildren(...buttons);
  }

  // change bekommt die aktuelle Liste und liefert die neue; renames = [[alt, neu], ...]
  function saveCategories(change, renames = []) {
    return enqueue(async () => {
      const res = await api('PUT', '/api/settings/categories', { categories: change(catPayload()) });
      categoriesSaved(res, renames);
      return res;
    });
  }

  function categoriesSaved(res, renames) {
    state.settings = res.settings;
    const names = new Set(categories().map((c) => c.name));
    const map = new Map(renames);
    const apply = (name) => {
      if (!name) return name;
      const n = map.has(name) ? map.get(name) : name;
      return names.has(n) ? n : null;
    };
    for (const p of state.projects) p.category = apply(p.category);
    if (state.draft) state.draft.category = apply(state.draft.category);
    for (const [id, fields] of state.unsaved) {
      if (fields.category) state.unsaved.set(id, { ...fields, category: apply(fields.category) });
    }
    if (![CAT_ALL, CAT_NONE, CAT_TODAY].includes(state.view.cat)) {
      const n = apply(state.view.cat);
      state.view.cat = n || CAT_ALL;
      saveView();
    }
    render();
    if (state.current) renderCatSel();
    if ($('settingsDialog').open) renderSettings();
  }

  function catPayload() {
    return categories().map((c) => ({ name: c.name, color: c.color }));
  }

  // ------------------------------------------------------------ Laden
  // quick: "Zuletzt geändert" nur aus dem Cache des Servers nehmen, damit die Karten sofort erscheinen.
  // Fehlende Werte holt loadModified() danach nach.
  // Laufen mehrere gleichzeitig, zählt nur das neueste; die anderen warten darauf.
  function load(manual = false, quick = false) {
    state.loading = loadNow(++state.loadSeq, manual, quick);
    return state.loading;
  }

  async function loadNow(seq, manual, quick) {
    const btn = $('refresh');
    if (manual) {
      btn.classList.remove('spinning');
      void btn.offsetWidth;
      btn.classList.add('spinning');
    }
    try {
      // Laufende Änderungen abwarten, sonst kann die Antwort ältere Daten enthalten. Kommt während des Ladens eine
      // dazu, noch einmal laden (dann schnell, „Zuletzt geändert“ kennt das Backend schon).
      let data;
      for (let i = 0; ; i++) {
        const chain = state.saveChain;
        await chain;
        if (seq !== state.loadSeq) return state.loading;
        // Ausgeblendete immer mitladen, gefiltert wird im Browser
        data = await api('GET', `/api/projects?hidden=1${manual && !i ? '&refresh=1' : ''}${quick || i ? '&quick=1' : ''}`);
        if (seq !== state.loadSeq) return state.loading;
        if (chain === state.saveChain) break;
      }
      const before = state.projects;
      state.projects = Array.isArray(data.projects) ? data.projects : [];
      followMoved(data.moved, before);
      overlayUnsaved();
      state.brokenFile = data.brokenFile || '';
      state.settings = data.settings || state.settings;
      state.warnings = readWarnings(data);
      const firstRun = Boolean(data.firstRun);
      state.loaded = true;
      state.loadError = '';
      state.lastLoad = Date.now();
      const v = state.view.cat;
      if (![CAT_ALL, CAT_NONE, CAT_TODAY].includes(v) && !categories().some((c) => c.name === v)) {
        state.view.cat = CAT_ALL;
        saveView();
      }
      // Noch nicht gespeicherte Änderungen im offenen Panel nicht überschreiben
      if (state.current && state.draft) {
        const p = findProject(state.current);
        if (p) Object.assign(p, cloneMeta(state.draft));
        else toast(t('load.currentGone'));
      }
      render();
      if (state.current) { updatePanelMeta(); renderCatSel(); }
      if ($('settingsDialog').open) renderSettings();
      if (firstRun && !state.welcomeShown && !document.querySelector('dialog[open]')) openWelcome();
      if (state.projects.some((p) => p.lastModifiedPending)) loadModified();
      return undefined;
    } catch (e) {
      if (seq !== state.loadSeq) return state.loading;
      const msg = t('load.failed', { e: e.message });
      toast(msg);
      // Noch gar nichts geladen: Meldung stehen lassen, sonst bliebe die Seite leer
      if (!state.loaded) { state.loadError = msg; render(); }
      return undefined;
    }
  }

  // Das Backend hat umbenannte Ordner wiedererkannt: alles, was hier noch am alten Pfad hängt, umstellen.
  // Die Liste gilt seit dem Programmstart, Erledigtes wird übersprungen.
  function followMoved(moved, before) {
    for (const { from, to } of Array.isArray(moved) ? moved : []) {
      const p = findProject(to);
      if (!p || findProject(from)) continue;
      const old = before.find((x) => x.id === from);
      for (const set of [state.todoOpen, state.todoDoneOpen, state.rejected, state.lost]) if (set.delete(from)) set.add(to);
      for (const map of [state.todoInput, state.todoDue, state.linkInput]) {
        for (const pre of ['', 'panel|', 'card|']) {
          if (map[pre + from] !== undefined) { map[pre + to] = map[pre + from]; delete map[pre + from]; }
        }
      }
      if (state.unsaved.has(from)) {
        state.unsaved.set(to, { ...state.unsaved.get(to), ...state.unsaved.get(from) });
        state.unsaved.delete(from);
      }
      for (const u of state.undo) if (u.id === from) u.id = to;
      if (state.current === from) {
        state.current = to;
        showPanelPath(p);
        Object.assign(p, cloneMeta(state.draft));
        renderPanelTodos();
      }
      if (old) toast(t('load.renamed', { from: old.name, to: p.name }), 'info', 6000);
    }
  }

  // Was noch nicht gespeichert ist, gilt weiter und wird bald erneut gespeichert
  function overlayUnsaved() {
    for (const [id, fields] of state.unsaved) {
      const p = findProject(id);
      if (p) {
        Object.assign(p, fields);
        state.lost.delete(id);
        scheduleRetry();
      } else if (!state.lost.has(id)) {
        state.lost.add(id);
        toast(t('save.lost', { n: leafName(id) }), 'error', 8000);
      }
    }
  }

  function leafName(path) {
    return path.split(/[\\/]/).filter(Boolean).pop() || path;
  }

  // Übernimmt nur die "Zuletzt geändert"-Felder, damit Eingaben im offenen Panel unberührt bleiben
  async function loadModified() {
    try {
      const data = await api('GET', '/api/projects?hidden=1');
      const byId = new Map((Array.isArray(data.projects) ? data.projects : []).map((p) => [p.id, p]));
      for (const p of state.projects) {
        const n = byId.get(p.id);
        if (!n) continue;
        p.lastModified = n.lastModified;
        p.lastModifiedFile = n.lastModifiedFile;
        p.lastModifiedPartial = n.lastModifiedPartial;
        p.lastModifiedPending = false;
      }
      render();
      if (state.current) updatePanelMeta();
    } catch (e) {
      // nicht schlimm: beim nächsten Laden kommen die Werte mit
    }
  }

  // Warnungen (z. B. Scan-Ordner nicht erreichbar) als { text, path }; mit Code übersetzt
  function readWarnings(data) {
    if (Array.isArray(data.warningItems)) {
      return data.warningItems.map((w) => ({
        text: hasText(`warn.${w.code}`) ? t(`warn.${w.code}`, { path: w.path }) : String(w.path || ''),
        path: w.path || '',
      }));
    }
    return (Array.isArray(data.warnings) ? data.warnings : []).map((w) => ({ text: w, path: String(w).replace(/^[^:]+:\s*/, '') }));
  }

  function findProject(id) {
    return state.projects.find((p) => p.id === id) || null;
  }

  function cloneMeta(p) {
    return {
      category: p.category || null,
      description: p.description || '',
      status: p.status,
      priority: p.priority,
      deadline: p.deadline || null,
      notes: p.notes || '',
      links: (p.links || []).map((l) => ({ title: l.title || '', url: l.url })),
      todos: (p.todos || []).map((x) => ({ text: x.text, done: Boolean(x.done), ...(x.due ? { due: x.due } : {}) })),
      pinned: Boolean(p.pinned),
    };
  }

  // ------------------------------------------------------------ Filtern & Sortieren
  function baseFiltered(terms) {
    // Status, Ausgeblendete und Suche – aber noch ohne Kategorie-Filter (für die Zähler)
    const f = state.view.status;
    const out = [];
    for (const p of state.projects) {
      if (p.hidden && !state.view.showHidden) continue;
      if (f !== 'alle' && p.status !== f) continue;
      const score = matchScore(p, terms);
      if (score < 0) continue;
      out.push({ p, score });
    }
    return out;
  }

  function inCategory(p, cat) {
    if (cat === CAT_ALL) return true;
    if (cat === CAT_NONE) return !p.category;
    return p.category === cat;
  }

  function sortList(items, terms) {
    const byName = (a, b) => collator.compare(a.name, b.name);
    const byDeadline = (a, b) => {
      if (!a.deadline && !b.deadline) return 0;
      if (!a.deadline) return 1;
      if (!b.deadline) return -1;
      return a.deadline < b.deadline ? -1 : a.deadline > b.deadline ? 1 : 0;
    };
    const byPrio = (a, b) => PRIO_RANK[a.priority] - PRIO_RANK[b.priority];
    const byModified = (a, b) => (Date.parse(b.lastModified) || 0) - (Date.parse(a.lastModified) || 0);
    const byCat = (a, b) => catIndex(a.category) - catIndex(b.category);
    // Erledigte Projekte stehen bei Deadline/Priorität hinten
    const byDone = (a, b) => (a.status === 'fertig') - (b.status === 'fertig');
    const byPin = (a, b) => Boolean(b.pinned) - Boolean(a.pinned);

    const cmp = {
      deadline: (a, b) => byDone(a, b) || byDeadline(a, b) || byPrio(a, b) || byName(a, b),
      priority: (a, b) => byDone(a, b) || byPrio(a, b) || byDeadline(a, b) || byName(a, b),
      modified: (a, b) => byModified(a, b) || byName(a, b),
      name: byName,
      category: (a, b) => byCat(a, b) || byName(a, b),
    }[state.view.sort];

    return items.sort((x, y) => (terms.length ? y.score - x.score : 0) || byPin(x.p, y.p) || cmp(x.p, y.p)).map((x) => x.p);
  }

  // ------------------------------------------------------------ Rendern
  let typeTimer = null;
  // Beim Tippen: Die Karten liegen hinter dem Panel und müssen nicht jedem Buchstaben folgen
  function renderSoon() {
    clearTimeout(typeTimer);
    typeTimer = setTimeout(render, TYPE_DELAY);
  }

  function render() {
    if (postponed(render)) return;
    clearTimeout(typeTimer);
    // Fokus merken, damit er das Neuzeichnen übersteht
    const active = document.activeElement;
    const focusKey = active && active.dataset && active.dataset.id !== undefined && active.closest('#grid')
      ? { id: active.dataset.id, act: active.dataset.act } : null;

    for (const chip of document.querySelectorAll('#filter .chip')) {
      chip.setAttribute('aria-pressed', String(chip.dataset.status === state.view.status));
    }

    const terms = searchTerms();
    const base = baseFiltered(terms);
    renderSidebar(base);
    const today = state.view.cat === CAT_TODAY;
    document.body.dataset.view = today ? 'today' : 'cards';

    const items = today ? [] : base.filter((x) => inCategory(x.p, state.view.cat));
    const list = sortList(items, terms);
    const grid = $('grid');

    let rows = [];
    if (today) {
      rows = renderToday(terms);
    } else if (state.view.group) {
      const groups = [];
      for (const c of categories()) groups.push({ name: c.name, color: c.color, items: list.filter((p) => p.category === c.name) });
      groups.push({ name: null, color: null, items: list.filter((p) => !p.category) });
      grid.replaceChildren(...groups.filter((g) => g.items.length).map((g) => {
        const sec = el('section', 'group');
        const h = el('h2', 'group-head');
        const dot = el('span', g.name ? 'dot' : 'dot dot-none');
        if (g.color) dot.style.setProperty('--c', g.color);
        h.append(dot, el('span', null, g.name || t('cat.none')), el('span', 'count', String(g.items.length)));
        const g2 = el('div', 'grid');
        g2.replaceChildren(...g.items.map((p) => buildCard(p, terms)));
        sec.append(h, g2);
        return sec;
      }));
    } else {
      const g = el('div', 'grid');
      g.replaceChildren(...list.map((p) => buildCard(p, terms)));
      grid.replaceChildren(g);
    }

    // Leere Zustände
    const empty = $('empty');
    const visibleTotal = state.projects.filter((p) => !p.hidden || state.view.showHidden).length;
    if (!state.loaded) {
      if (state.loadError) showEmpty(state.loadError, t('load.retry'), () => load(true));
      else empty.hidden = true;
    } else if (visibleTotal === 0) {
      showEmpty(t('empty.none'));
    } else if (today) {
      const filtered = state.view.search.trim() || state.view.status !== 'alle';
      if (rows.length) empty.hidden = true;
      else if (filtered) showEmpty(t('today.filter'), t('empty.reset'), () => resetFilters(CAT_TODAY));
      else showEmpty(t('today.empty'));
    } else if (list.length === 0) {
      showEmpty(state.view.search.trim() ? t('empty.noMatch', { q: state.view.search.trim() }) : t('empty.filter'),
        t('empty.reset'), () => resetFilters());
    } else {
      empty.hidden = true;
    }
    $('resultCount').textContent = !state.loaded ? '' : today ? t('today.count', { n: rows.length }) : list.length === visibleTotal
      ? t('count.projects', { n: list.length })
      : t('count.of', { n: list.length, total: visibleTotal });

    // Warnungen (z. B. Scan-Ordner nicht erreichbar)
    const w = $('warnings');
    w.replaceChildren(...state.warnings.map((x) => el('p', null, x.text)));
    w.hidden = state.warnings.length === 0;

    if (focusKey) {
      const sel = `[data-id="${CSS.escape(focusKey.id)}"][data-act="${CSS.escape(focusKey.act || '')}"]`;
      let target = grid.querySelector(sel);
      // To-do verschwunden (gelöscht oder nach „Erledigt“ gewandert): ins Eingabefeld der Liste
      if (!target && /^todo-/.test(focusKey.act || '')) {
        target = grid.querySelector(`[data-id="${CSS.escape(focusKey.id)}"][data-act="todo-new"]`);
      }
      if (target) {
        target.focus({ preventScroll: true });
        if (target.type === 'text') target.setSelectionRange(target.value.length, target.value.length);
      }
    }
  }

  // Hinweis statt der Karten, auf Wunsch mit Knopf darunter
  function showEmpty(text, label, action) {
    const empty = $('empty');
    // Unverändert stehen lassen, damit ein Neuzeichnen dem Knopf nicht den Fokus nimmt
    if (empty.hidden || empty.dataset.key !== `${text}|${label || ''}`) {
      empty.dataset.key = `${text}|${label || ''}`;
      empty.replaceChildren(el('span', null, text));
      if (label) {
        const b = el('button', 'btn', label);
        b.type = 'button';
        b.addEventListener('click', action);
        empty.appendChild(b);
      }
    }
    empty.hidden = false;
  }

  function resetFilters(cat = CAT_ALL) {
    Object.assign(state.view, { search: '', status: 'alle', cat });
    $('search').value = '';
    saveView();
    render();
    $('search').focus();
  }

  function renderSidebar(base) {
    const counts = new Map();
    let none = 0;
    for (const { p } of base) {
      if (p.category) counts.set(p.category, (counts.get(p.category) || 0) + 1);
      else none++;
    }
    const due = dueNow();
    const entries = [{ key: CAT_TODAY, label: t('side.today'), count: due, dot: 'dot dot-today', title: t('side.todayTitle', { n: due }) },
      { key: CAT_ALL, label: t('side.all'), count: base.length, dot: 'dot dot-all' }];
    for (const c of categories()) entries.push({ key: c.name, label: c.name, count: counts.get(c.name) || 0, color: c.color });
    entries.push({ key: CAT_NONE, label: t('cat.none'), count: none, dot: 'dot dot-none' });

    $('catList').replaceChildren(...entries.map((e) => {
      const b = el('button', 'cat-item');
      if (e.key === CAT_TODAY && e.count) b.classList.add('is-due');
      b.type = 'button';
      b.dataset.cat = e.key;
      b.setAttribute('aria-current', String(state.view.cat === e.key));
      const dot = el('span', e.dot || 'dot');
      if (e.color) dot.style.setProperty('--c', e.color);
      b.append(dot, el('span', 'label', e.label), el('span', 'count', String(e.count)));
      b.title = e.title || e.label;
      return b;
    }));

    // Dropdown für schmale Fenster
    const sel = $('catSelect');
    sel.replaceChildren(...entries.map((e) => option(e.key, `${e.label} (${e.count})`)));
    sel.value = state.view.cat;

    const hiddenCount = state.projects.filter((p) => p.hidden).length;
    $('hiddenCount').textContent = hiddenCount ? `(${hiddenCount})` : '';
    $('hiddenToggle').checked = state.view.showHidden;
    $('groupToggle').checked = state.view.group;
  }

  function buildCard(p, terms) {
    const card = el('article', 'card');
    card.dataset.prio = p.priority;
    card.dataset.status = p.status;
    card.dataset.project = p.id;
    if (p.missing) card.classList.add('is-missing');
    if (p.hidden) card.classList.add('is-hidden');

    // Kopf
    const head = el('div', 'card-head');
    const title = el('button', 'card-title');
    title.appendChild(highlight(p.name, terms));
    title.type = 'button';
    title.dataset.id = p.id;
    title.dataset.act = 'open';
    title.setAttribute('aria-haspopup', 'dialog');
    title.title = p.path;
    const badge = el('span', 'badge', statusLabel(p.status));
    badge.dataset.status = p.status;
    const pin = el('button', 'icon-btn card-pin');
    pin.type = 'button';
    pin.dataset.id = p.id;
    pin.dataset.act = 'pin';
    pin.setAttribute('aria-pressed', String(Boolean(p.pinned)));
    pin.setAttribute('aria-label', t('card.pinLabel', { n: p.name }));
    pin.title = t(p.pinned ? 'card.unpin' : 'card.pin');
    pin.appendChild(icon('pin'));
    const right = el('div', 'card-head-right');
    right.append(pin, badge);
    head.append(title, right);

    // Kategorie & Kennzeichen
    const tags = el('div', 'tags');
    if (p.category) {
      const cb = el('span', 'cat-badge', p.category);
      cb.style.setProperty('--c', catColor(p.category) || '#a39a8e');
      tags.appendChild(cb);
    } else {
      tags.appendChild(el('span', 'cat-badge none', t('cat.none')));
    }
    if (p.source === 'manual') {
      const tag = el('span', 'tag', t('tag.manual'));
      tag.title = t('tag.manualTitle');
      tags.appendChild(tag);
    }
    if (p.hidden) tags.appendChild(el('span', 'tag', t('tag.hidden')));

    // Beschreibung (ohne Beschreibung: Notizvorschau)
    let desc;
    const d = (p.description || '').trim();
    const notesText = (p.notes || '').trim();
    if (d) {
      desc = el('p', 'card-desc');
      desc.appendChild(highlight(d, terms));
      desc.title = d;
    } else if (notesText) {
      desc = el('p', 'card-desc is-notes', notesText);
    } else {
      desc = el('p', 'card-desc empty-desc', t('card.noDesc'));
    }

    // Meta
    const meta = el('div', 'card-meta');
    if (p.missing) {
      meta.appendChild(el('p', 'missing-note', t('card.missing')));
      const pl = el('div', 'meta-line');
      pl.appendChild(icon('path'));
      const ps = el('span', 'path', p.path);
      ps.title = p.path;
      pl.appendChild(ps);
      meta.appendChild(pl);
    } else {
      const dl = el('div', 'meta-line deadline');
      dl.appendChild(icon('calendar'));
      const info = deadlineInfo(p.deadline, p.status);
      if (info) {
        if (info.cls) dl.classList.add(info.cls);
        if (info.text) dl.append(el('span', 'strong', info.text), el('span', null, `· ${info.date}`));
        else dl.appendChild(el('span', null, info.date));
      } else {
        dl.appendChild(el('span', null, t('card.noDeadline')));
      }
      const mod = el('div', 'meta-line');
      mod.appendChild(icon('clock'));
      mod.appendChild(el('span', null, t('card.modified', { t: modifiedText(p) })));
      mod.title = modifiedTooltip(p);
      const pr = el('div', 'meta-line');
      pr.appendChild(el('span', 'prio-dot'));
      pr.appendChild(el('span', null, t('card.priority', { p: prioLabel(p.priority) })));
      meta.append(dl, mod, pr);
    }

    // Aktionen
    const actions = el('div', 'card-actions');
    if (p.missing) {
      if (p.source === 'manual') {
        actions.append(
          actionButton(p.id, 'relocate', t('card.relocate'), 'relocate'),
          actionButton(p.id, 'remove', t('common.remove'), 'remove'),
        );
      }
    } else {
      if (p.start) {
        const s = actionButton(p.id, 'start', t('card.start'), 'play');
        s.classList.add('btn-accent', 'btn-start');
        s.title = t(p.start.type === 'url' ? 'card.startOpens' : 'card.startRuns', { v: p.start.value });
        actions.appendChild(s);
      }
      actions.append(
        actionButton(p.id, 'folder', t('card.openFolder'), 'folder'),
        actionButton(p.id, 'vscode', t('card.openCode'), 'code'),
      );
    }

    card.append(head, tags, desc, meta, buildTodoZone(p, terms), actions);
    return card;
  }

  // ------------------------------------------------------------ To-dos
  function todoCounts(p) {
    const list = p.todos || [];
    const done = list.filter((x) => x.done).length;
    const now = todayYMD();
    const due = list.filter((x) => !x.done && x.due && x.due <= now).length;
    return { total: list.length, done, open: list.length - done, due };
  }

  function todoSummary(p) {
    const c = todoCounts(p);
    if (!c.total) return t('todo.none');
    return t('todo.summary', c) + (c.due ? ` · ${t('todo.dueCount', { n: c.due })}` : '');
  }

  // Auf der Karte: Zeile mit dem Stand, ein Klick klappt die Liste auf
  function buildTodoZone(p, terms) {
    const zone = el('div', 'todo-zone');
    const c = todoCounts(p);
    const open = state.todoOpen.has(p.id);
    const tg = el('button', 'todo-toggle');
    tg.type = 'button';
    tg.dataset.id = p.id;
    tg.dataset.act = 'todo-toggle';
    tg.setAttribute('aria-expanded', String(open));
    tg.title = t('todo.toggleTitle');
    if (!c.total) tg.classList.add('is-empty');
    if (c.open) tg.classList.add('has-open');
    if (c.due) tg.classList.add('is-due');
    if (terms.length && (p.todos || []).some((x) => terms.some((term) => fold(x.text).includes(term)))) {
      tg.classList.add('has-match');
      tg.title = `${t('todo.toggleTitle')} – ${t('todo.searchHit')}`;
    }
    tg.append(icon('todo'), el('span', 'todo-sum', todoSummary(p)), icon('chevron'));
    tg.addEventListener('click', () => {
      if (open) state.todoOpen.delete(p.id); else state.todoOpen.add(p.id);
      render();
      const card = document.querySelector(`#grid .card[data-project="${CSS.escape(p.id)}"]`);
      const next = card && card.querySelector(open ? '[data-act="todo-toggle"]' : '[data-act="todo-new"]');
      if (next) next.focus();
    });
    zone.appendChild(tg);
    if (open) zone.appendChild(buildTodoBox(p, false, terms));
    return zone;
  }

  // Die Liste selbst; inPanel: Texte direkt bearbeitbar
  function buildTodoBox(p, inPanel, terms = []) {
    const id = p.id;
    const list = p.todos || [];
    const box = el('div', 'todo-box');
    const openUl = el('ul', 'todo-list');
    const doneItems = [];
    list.forEach((item, i) => {
      if (item.done) doneItems.push([item, i]);
      else openUl.appendChild(todoItem(p, item, i, inPanel, terms));
    });
    if (openUl.children.length) box.appendChild(openUl);

    // Neue Aufgabe
    const form = el('form', 'todo-new');
    form.noValidate = true;
    const input = el('input');
    input.type = 'text';
    input.maxLength = MAX_TODO_LEN;
    input.placeholder = t('todo.newPh');
    input.autocomplete = 'off';
    input.setAttribute('aria-label', t('todo.newLabel'));
    input.dataset.id = id;
    input.dataset.act = 'todo-new';
    const key = `${inPanel ? 'panel' : 'card'}|${id}`;
    input.value = state.todoInput[key] || '';
    input.addEventListener('input', () => { state.todoInput[key] = input.value; });
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || inPanel) return;
      e.preventDefault();
      if (input.value) { input.value = ''; state.todoInput[key] = ''; return; }
      state.todoOpen.delete(id);
      render();
      const tg = document.querySelector(`#grid [data-id="${CSS.escape(id)}"][data-act="todo-toggle"]`);
      if (tg) tg.focus();
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = input.value.replace(/[\r\n\t]+/g, ' ').trim();
      if (!text) return;
      const cur = findProject(id);
      if (!cur) return;
      if ((cur.todos || []).length >= MAX_TODOS) { toast(t('todo.max', { n: MAX_TODOS })); return; }
      const due = state.todoDue[key];
      state.todoInput[key] = '';
      delete state.todoDue[key];
      input.value = '';
      setTodos(id, [...(cur.todos || []), { text: text.slice(0, MAX_TODO_LEN), done: false, ...(due ? { due } : {}) }]);
    });
    const holder = el('span', 'due-holder');
    const showDue = () => {
      const field = dueField(state.todoDue[key] || null, {
        label: t('todo.dueNew'),
        clear: true,
        onPick: (v) => {
          state.todoDue[key] = v;
          if (holder.isConnected) { showDue(); input.focus(); return; }
          // Liste wurde neu gezeichnet, während der Kalender offen war
          render();
          renderPanelTodos();
          const now = document.querySelector(`${inPanel ? '#todoPanel' : '#grid'} [data-id="${CSS.escape(id)}"][data-act="todo-new"]`);
          if (now) now.focus();
        },
      });
      field.firstChild.dataset.id = id;
      field.firstChild.dataset.act = 'todo-due-new';
      holder.replaceChildren(field);
    };
    showDue();
    form.append(input, holder);
    box.appendChild(form);

    // Erledigte, eingeklappt
    if (doneItems.length) {
      const isOpen = state.todoDoneOpen.has(id);
      const sum = el('button', 'todo-done-toggle');
      sum.type = 'button';
      sum.dataset.id = id;
      sum.dataset.act = 'todo-done';
      sum.setAttribute('aria-expanded', String(isOpen));
      sum.append(icon('chevron'), el('span', null, t('todo.doneSection', { n: doneItems.length })));
      sum.addEventListener('click', () => {
        if (isOpen) state.todoDoneOpen.delete(id); else state.todoDoneOpen.add(id);
        render();
        renderPanelTodos();
      });
      box.appendChild(sum);
      if (isOpen) {
        const ul = el('ul', 'todo-list is-done-list');
        for (const [item, i] of doneItems) ul.appendChild(todoItem(p, item, i, inPanel, terms));
        const clear = el('button', 'btn btn-small todo-clear', t('todo.clearDone'));
        clear.type = 'button';
        clear.dataset.id = id;
        clear.dataset.act = 'todo-clear';
        clear.addEventListener('click', () => {
          const cur = findProject(id);
          if (cur) removeTodos(id, (cur.todos || []).flatMap((x, k) => (x.done ? [k] : [])));
        });
        box.append(ul, clear);
      }
    }
    return box;
  }

  let todoUid = 0;
  function todoItem(p, item, i, inPanel, terms) {
    const id = p.id;
    const li = el('li', item.done ? 'todo-item is-done' : 'todo-item');
    const cb = el('input');
    cb.type = 'checkbox';
    cb.checked = item.done;
    cb.id = `todo-cb-${++todoUid}`;
    cb.dataset.id = id;
    cb.dataset.act = `todo-check-${i}`;
    // Die Liste kann sich geändert haben, seit dieser Eintrag gezeichnet wurde: Stelle immer neu bestimmen
    const at = () => todoIndex(id, item, i);
    cb.addEventListener('change', () => updateTodo(id, at(), { done: cb.checked }));
    let text;
    if (inPanel) {
      text = el('input', 'todo-text');
      text.type = 'text';
      text.value = item.text;
      text.maxLength = MAX_TODO_LEN;
      text.setAttribute('aria-label', t('todo.edit'));
      text.dataset.id = id;
      text.dataset.act = `todo-text-${i}`;
      cb.setAttribute('aria-label', item.text);
      text.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); text.blur(); } });
      text.addEventListener('change', () => {
        const v = text.value.replace(/[\r\n\t]+/g, ' ').trim().slice(0, MAX_TODO_LEN);
        if (!v) { removeTodos(id, [at()]); return; }
        // Nur der Text ändert sich: Liste stehen lassen, sonst verlöre das nächste Feld den Fokus
        updateTodo(id, at(), { text: v }, true);
        item = { ...item, text: v };
        text.value = v;
        cb.setAttribute('aria-label', v);
        del.setAttribute('aria-label', t('todo.delete', { t: v }));
      });
    } else {
      text = el('label', 'todo-text');
      text.htmlFor = cb.id;
      text.appendChild(highlight(item.text, terms));
      text.title = item.text;
    }
    const del = el('button', 'icon-btn todo-del');
    del.type = 'button';
    del.title = t('common.delete');
    del.setAttribute('aria-label', t('todo.delete', { t: item.text }));
    del.dataset.id = id;
    del.dataset.act = `todo-del-${i}`;
    del.appendChild(icon('close'));
    del.addEventListener('click', () => removeTodos(id, [at()]));
    const due = dueField(item.due || null, {
      label: t('todo.dueOf', { t: item.text }),
      done: item.done,
      clear: inPanel,
      onPick: (v) => updateTodo(id, at(), { due: v || undefined }),
    });
    due.firstChild.dataset.id = id;
    due.firstChild.dataset.act = `todo-due-${i}`;
    li.append(cb, text, due, del);
    return li;
  }

  // Aktuelle Stelle eines gezeichneten To-dos (bei gleichen die nächstgelegene), -1 wenn es weg ist
  function todoIndex(id, item, i) {
    const list = (findProject(id) || {}).todos || [];
    let best = -1;
    list.forEach((x, k) => {
      if (x.text === item.text && x.done === item.done && (x.due || '') === (item.due || '') && (best < 0 || Math.abs(k - i) < Math.abs(best - i))) best = k;
    });
    return best;
  }

  // To-do-Text, Startziel und Kategorie-Name werden erst beim Verlassen des Feldes übernommen (change). Vor dem
  // Schließen des Panels oder Fensters das Feld deshalb verlassen: change läuft dabei sofort und reiht das
  // Speichern ein.
  function commitPendingEdit() {
    const a = document.activeElement;
    if (a && a.matches && a.matches('input.todo-text, #startFileInput, #startUrlInput, #catEditList input')) a.blur();
  }

  // ------------------------------------------------------------ Datum eines To-dos
  function toYMD(d) {
    return `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  const todayYMD = () => toYMD(new Date());

  // Kalender-Knopf, der auch das gewählte Datum zeigt
  function dueField(due, { label, onPick, clear = false, done = false }) {
    const wrap = el('span', due ? 'due' : 'due is-empty');
    const btn = el('button', 'due-btn');
    btn.type = 'button';
    btn.appendChild(icon('calendar'));
    btn.setAttribute('aria-label', label);
    btn.title = t('todo.dueAdd');
    const info = due && deadlineInfo(due, done ? 'fertig' : '');
    if (info) {
      const text = info.text && info.diff <= SOON_DAYS ? info.text : info.date;
      if (info.cls) wrap.classList.add(info.cls);
      btn.appendChild(el('span', null, text));
      btn.setAttribute('aria-label', `${label}: ${info.date}${info.text ? `, ${info.text}` : ''}`);
      btn.title = info.date;
    }
    btn.setAttribute('aria-haspopup', 'dialog');
    btn.addEventListener('click', () => {
      if (calendar && calendar.anchor === btn) closeCalendar(true);
      else openCalendar(btn, { value: due, label, onPick });
    });
    wrap.append(btn);
    if (due && clear) {
      const x = el('button', 'icon-btn due-clear');
      x.type = 'button';
      x.title = t('todo.dueClear');
      x.setAttribute('aria-label', t('todo.dueClear'));
      x.appendChild(icon('close'));
      x.addEventListener('click', () => onPick(null));
      wrap.appendChild(x);
    }
    return wrap;
  }

  // ------------------------------------------------------------ Kalender
  // Eigene Auswahl statt der des Systems: sieht überall gleich aus. Sie hängt am body, damit sie das Neuzeichnen der
  // Karten und des Panels übersteht.
  let calendar = null;         // offener Kalender: { anchor, close }

  function closeCalendar(focus = false) {
    if (calendar) calendar.close(focus);
  }

  // Erster Tag der Woche (0 = Sonntag): deutsch immer Montag, sonst wie im System üblich
  function weekStart() {
    if (lang === 'de') return 1;
    try {
      const l = new Intl.Locale(navigator.language);
      return (l.getWeekInfo ? l.getWeekInfo() : l.weekInfo).firstDay % 7;
    } catch {
      return 1;
    }
  }

  function openCalendar(anchor, { value, label, onPick, alignLeft = false }) {
    closeCalendar();
    const locale = lang === 'de' ? 'de-DE' : 'en-GB';
    const fmtMonth = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' });
    const fmtDay = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const fmtWeekday = new Intl.DateTimeFormat(locale, { weekday: 'short' });
    const start = weekStart();
    const plusDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
    // 31. Januar + 1 Monat = letzter Tag im Februar
    const plusMonths = (d, n) => {
      const last = new Date(d.getFullYear(), d.getMonth() + n + 1, 0).getDate();
      return new Date(d.getFullYear(), d.getMonth() + n, Math.min(d.getDate(), last));
    };
    const today = parseYMD(todayYMD());
    let at = parseYMD(value) || today;      // Tag, auf dem der Fokus liegt; bestimmt den Monat

    const box = el('div', 'cal');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', label);
    const button = (cls, text, run) => {
      const b = el('button', cls, text);
      b.type = 'button';
      b.addEventListener('click', run);
      return b;
    };
    const arrow = (cls, key, n) => {
      const b = button(`icon-btn ${cls}`, null, () => { at = plusMonths(at, n); draw(); });
      b.title = t(key);
      b.setAttribute('aria-label', t(key));
      b.appendChild(icon('chevron'));
      return b;
    };
    const title = el('div', 'cal-title');
    title.setAttribute('aria-live', 'polite');
    const head = el('div', 'cal-head');
    head.append(arrow('cal-prev', 'cal.prev', -1), title, arrow('cal-next', 'cal.next', 1));
    const week = el('div', 'cal-week');
    week.setAttribute('aria-hidden', 'true');
    // 1. Januar 2023 war ein Sonntag
    for (let i = 0; i < 7; i++) week.appendChild(el('span', null, fmtWeekday.format(new Date(2023, 0, 1 + start + i)).replace('.', '').slice(0, 2)));
    const days = el('div', 'cal-days');
    const foot = el('div', 'cal-foot');
    foot.append(
      button('cal-quick', t('cal.today'), () => pick(toYMD(today))),
      button('cal-quick', t('cal.tomorrow'), () => pick(toYMD(plusDays(today, 1)))),
      button('cal-quick', t('cal.week'), () => pick(toYMD(plusDays(today, 7)))),
    );
    if (value) foot.appendChild(button('cal-quick cal-clear', t('todo.dueClear'), () => pick(null)));
    box.append(head, week, days, foot);

    // Immer sechs Wochen, damit die Höhe beim Blättern gleich bleibt
    function draw(focus = false) {
      title.textContent = fmtMonth.format(at);
      const first = new Date(at.getFullYear(), at.getMonth(), 1);
      const from = plusDays(first, -((first.getDay() - start + 7) % 7));
      days.replaceChildren();
      for (let i = 0; i < 42; i++) {
        const d = plusDays(from, i);
        const v = toYMD(d);
        const b = button('cal-day', String(d.getDate()), () => pick(v));
        b.dataset.date = v;
        b.tabIndex = v === toYMD(at) ? 0 : -1;
        b.setAttribute('aria-label', fmtDay.format(d));
        b.setAttribute('aria-pressed', String(v === value));
        if (d.getMonth() !== at.getMonth()) b.classList.add('is-other');
        if (v === toYMD(today)) { b.classList.add('is-today'); b.setAttribute('aria-current', 'date'); }
        days.appendChild(b);
      }
      if (focus) days.querySelector('[tabindex="0"]').focus({ preventScroll: true });
    }

    // Der Knopf kann inzwischen neu gezeichnet sein
    const area = anchor.closest('#todoPanel') ? '#todoPanel' : '#grid';
    const { id, act } = anchor.dataset;
    const knob = () => (anchor.isConnected ? anchor : document.querySelector(`${area} [data-id="${CSS.escape(id)}"][data-act="${CSS.escape(act)}"]`));

    // Unter dem Knopf, sonst darüber; immer ganz im Fenster
    function place() {
      const k = knob();
      if (!k) return;
      const r = k.getBoundingClientRect();
      const [w, h] = [box.offsetWidth, box.offsetHeight];
      const below = r.bottom + 6;
      const above = r.top - h - 6;
      const top = below + h > innerHeight - 8 && above >= 8 ? above : below;
      box.style.left = `${Math.max(8, Math.min(alignLeft ? r.left : r.right - w, innerWidth - w - 8))}px`;
      box.style.top = `${Math.max(8, Math.min(top, innerHeight - h - 8))}px`;
    }

    function close(focus) {
      calendar = null;
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('scroll', place, true);
      document.removeEventListener('transitionend', place, true);
      window.removeEventListener('resize', place);
      box.remove();
      const k = knob();
      if (k) {
        k.removeAttribute('aria-expanded');
        if (focus) k.focus({ preventScroll: true });
      }
    }

    function pick(v) {
      close(true);
      if ((v || null) !== (value || null)) onPick(v);
    }

    function outside(e) {
      if (!box.contains(e.target) && !anchor.contains(e.target)) close(false);
    }

    box.addEventListener('keydown', (e) => {
      // Strg+P und Ähnliches gilt weiter, alles andere bleibt im Kalender (Esc schließt sonst das Panel dahinter)
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); close(true); return; }
      if (e.key === 'Tab') {
        const stops = [...box.querySelectorAll('button')].filter((b) => b.tabIndex >= 0);
        const i = stops.indexOf(document.activeElement);
        e.preventDefault();
        stops[(i + (e.shiftKey ? -1 : 1) + stops.length) % stops.length].focus();
        return;
      }
      if (!e.target.classList.contains('cal-day')) return;
      const inWeek = (at.getDay() - start + 7) % 7;
      const next = {
        ArrowLeft: () => plusDays(at, -1),
        ArrowRight: () => plusDays(at, 1),
        ArrowUp: () => plusDays(at, -7),
        ArrowDown: () => plusDays(at, 7),
        Home: () => plusDays(at, -inWeek),
        End: () => plusDays(at, 6 - inWeek),
        PageUp: () => plusMonths(at, e.shiftKey ? -12 : -1),
        PageDown: () => plusMonths(at, e.shiftKey ? 12 : 1),
      }[e.key];
      if (!next) return;
      e.preventDefault();
      at = next();
      draw(true);
    });

    calendar = { anchor, close };
    anchor.setAttribute('aria-expanded', 'true');
    draw();
    document.body.appendChild(box);
    place();
    days.querySelector('[tabindex="0"]').focus({ preventScroll: true });
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('scroll', place, true);
    document.addEventListener('transitionend', place, true);     // das Panel fährt vielleicht gerade noch herein
    window.addEventListener('resize', place);
  }

  // ------------------------------------------------------------ Seite „Heute“
  // Heute oder früher fällig, über alle Projekte (für die Zahl in der Seitenleiste)
  function dueNow() {
    const now = todayYMD();
    let n = 0;
    for (const p of state.projects) {
      if (p.hidden || p.status === 'fertig') continue;
      n += todoCounts(p).due;
      if (p.deadline && p.deadline <= now) n++;
    }
    return n;
  }

  // Offene To-dos aller Projekte, dazu Deadlines von Projekten, die bald sind; das Dringendste zuerst.
  // Statusfilter und Suche gelten auch hier, fertige Projekte erscheinen nur mit dem Filter „Fertig“.
  function todayRows(terms) {
    const rows = [];
    const hit = (p, text) => {
      const s = fold([text, p.name, p.category || ''].join('\n'));
      return terms.every((term) => s.includes(term));
    };
    for (const { p } of baseFiltered([])) {
      if (p.status === 'fertig' && state.view.status !== 'fertig') continue;
      const d = p.status !== 'fertig' && deadlineInfo(p.deadline, p.status);
      if (d && d.diff <= SOON_DAYS && hit(p, t('panel.deadline'))) rows.push({ p, due: p.deadline, diff: d.diff, i: -1 });
      (p.todos || []).forEach((item, i) => {
        if (item.done || !hit(p, item.text)) return;
        const info = deadlineInfo(item.due, '');
        rows.push({ p, item, i, due: item.due || null, diff: info ? info.diff : Infinity });
      });
    }
    const far = '9999-99-99';
    const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    return rows.sort((a, b) => cmp(a.due || far, b.due || far)
      || Boolean(b.p.pinned) - Boolean(a.p.pinned)
      || PRIO_RANK[a.p.priority] - PRIO_RANK[b.p.priority]
      || cmp(a.p.deadline || far, b.p.deadline || far)
      || collator.compare(a.p.name, b.p.name) || a.i - b.i);
  }

  function renderToday(terms) {
    const rows = todayRows(terms);
    const parts = [
      ['overdue', (d) => d < 0],
      ['today', (d) => d === 0],
      ['soon', (d) => d > 0 && d <= SOON_DAYS],
      ['later', (d) => d > SOON_DAYS && d < Infinity],
      ['none', (d) => d === Infinity],
    ];
    const wrap = el('div', 'today todo-zone');
    for (const [key, fits] of parts) {
      const list = rows.filter((r) => fits(r.diff));
      if (!list.length) continue;
      const sec = el('section', `today-group is-${key}`);
      const h = el('h2', 'group-head');
      h.append(el('span', null, t(`today.${key}`)), el('span', 'count', String(list.length)));
      const ul = el('ul', 'today-list');
      ul.append(...list.map((r) => todayItem(r, terms)));
      sec.append(h, ul);
      wrap.appendChild(sec);
    }
    $('grid').replaceChildren(wrap);
    return rows;
  }

  function todayItem({ p, item, i, due }, terms) {
    const id = p.id;
    const li = el('li', item ? 'today-item todo-item' : 'today-item todo-item is-deadline');
    const project = el('button', 'today-project');
    project.type = 'button';
    project.dataset.id = id;
    project.dataset.act = 'open';
    project.title = t('today.open', { n: p.name });
    const dot = el('span', p.category ? 'dot' : 'dot dot-none');
    if (p.category) dot.style.setProperty('--c', catColor(p.category) || '#a39a8e');
    const name = el('span', 'label');
    name.appendChild(highlight(p.name, terms));
    project.append(dot, name);
    project.addEventListener('click', () => openPanel(id, project));

    if (!item) {
      const info = deadlineInfo(due, p.status);
      const chip = el('span', `due ${info.cls}`);
      chip.title = info.date;
      chip.appendChild(el('span', 'due-text', info.text));
      const mark = el('span', 'today-mark');
      mark.appendChild(icon('calendar'));
      li.append(mark, el('span', 'todo-text', t('today.deadline')), chip, project);
      return li;
    }

    const at = () => todoIndex(id, item, i);
    const cb = el('input');
    cb.type = 'checkbox';
    cb.id = `todo-cb-${++todoUid}`;
    cb.dataset.id = id;
    cb.dataset.act = `todo-check-${i}`;
    cb.addEventListener('change', () => {
      const pos = [...document.querySelectorAll('#grid .today-item input[type="checkbox"]')].indexOf(cb);
      updateTodo(id, at(), { done: true });
      undoToast(id, t('today.done', { t: item.text }), (now) => {
        const k = todoIndex(now, { ...item, done: true }, i);
        if (k >= 0) updateTodo(now, k, { done: false });
      });
      // Die Zeile ist weg: weiter mit der nächsten
      const boxes = document.querySelectorAll('#grid .today-item input[type="checkbox"]');
      if (boxes.length) boxes[Math.min(pos, boxes.length - 1)].focus({ preventScroll: true });
    });
    const text = el('label', 'todo-text');
    text.htmlFor = cb.id;
    text.appendChild(highlight(item.text, terms));
    const field = dueField(item.due || null, {
      label: t('todo.dueOf', { t: item.text }),
      onPick: (v) => updateTodo(id, at(), { due: v || undefined }),
    });
    field.firstChild.dataset.id = id;
    field.firstChild.dataset.act = `todo-due-${i}`;
    li.append(cb, text, field, project);
    return li;
  }

  // ------------------------------------------------------------ Anpinnen
  function togglePin(id) {
    const p = findProject(id);
    if (!p) return;
    p.pinned = !p.pinned;
    if (state.current === id && state.draft) state.draft.pinned = p.pinned;
    render();
    queueSave(id, { pinned: p.pinned });
  }

  function updateTodo(id, i, change, keepPanel = false) {
    const p = findProject(id);
    if (!p || !p.todos || !p.todos[i]) { render(); renderPanelTodos(); return; }
    setTodos(id, p.todos.map((x, k) => (k === i ? { ...x, ...change } : x)), keepPanel);
  }

  function removeTodos(id, indexes) {
    const p = findProject(id);
    if (!p || !p.todos) return;
    const removed = indexes.filter((i) => p.todos[i]).map((i) => [p.todos[i], i]);
    if (!removed.length) return;
    setTodos(id, p.todos.filter((x, k) => !indexes.includes(k)));
    undoToast(id, removed.length === 1 ? t('todo.deleted', { t: removed[0][0].text }) : t('todo.deletedMany', { n: removed.length }), (now) => {
      const list = reinsert(findProject(now).todos || [], removed);
      if (list.length > MAX_TODOS) toast(t('todo.max', { n: MAX_TODOS }));
      else setTodos(now, list);
    });
  }

  // Einzige Stelle, die To-dos ändert (Karte und Panel): sofort anzeigen und speichern
  function setTodos(id, todos, keepPanel = false) {
    const p = findProject(id);
    if (!p) return;
    p.todos = todos;
    if (state.current === id && state.draft) state.draft.todos = todos.map((x) => ({ ...x }));
    render();
    if (keepPanel) renderPanelTodoSum(p);
    else renderPanelTodos();
    if (state.current === id) setSaveState('…');
    queueSave(id, { todos });
  }

  function renderPanelTodos() {
    const wrap = $('todoPanel');
    const p = state.current && findProject(state.current);
    if (!p || postponed(renderPanelTodos)) return;
    const active = document.activeElement;
    const act = wrap.contains(active) ? active.dataset.act : null;
    wrap.replaceChildren(buildTodoBox(p, true));
    renderPanelTodoSum(p);
    if (act) {
      const target = wrap.querySelector(`[data-act="${CSS.escape(act)}"]`) || wrap.querySelector('[data-act="todo-new"]');
      if (target) {
        target.focus({ preventScroll: true });
        if (target.type === 'text') target.setSelectionRange(target.value.length, target.value.length);
      }
    }
  }

  function renderPanelTodoSum(p) {
    if (state.current === p.id) $('todoPanelSum').textContent = todoCounts(p).total ? `· ${todoSummary(p)}` : '';
  }

  function actionButton(id, act, label, iconName) {
    const b = el('button', 'btn');
    b.type = 'button';
    b.dataset.id = id;
    b.dataset.act = act;
    b.append(icon(iconName), document.createTextNode(label));
    return b;
  }

  // Sorgt dafür, dass ein Projekt nicht durch Filter oder Suche verborgen ist
  function revealProject(id, highlightCard = true) {
    const p = findProject(id);
    if (!p) return null;
    let changedView = false;
    if (state.view.status !== 'alle' && state.view.status !== p.status) { state.view.status = 'alle'; changedView = true; }
    if (!inCategory(p, state.view.cat)) { state.view.cat = CAT_ALL; changedView = true; }
    if (matchScore(p, searchTerms()) < 0) { state.view.search = ''; $('search').value = ''; changedView = true; }
    if (p.hidden && !state.view.showHidden) { state.view.showHidden = true; changedView = true; }
    if (changedView) saveView();
    render();
    const card = document.querySelector(`#grid .card[data-project="${CSS.escape(id)}"]`);
    if (card && highlightCard) {
      card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      card.classList.remove('just-created');
      void card.offsetWidth;
      card.classList.add('just-created');
    }
    return card;
  }

  // ------------------------------------------------------------ Öffnen / Starten
  async function openTarget(id, target) {
    try {
      await api('POST', '/api/open', { id, target });
      if (['vscode', 'folder', 'start'].includes(target)) toast(t(`open.${target}`), 'info', 1800);
      return true;
    } catch (e) {
      toast(e.message);
      return false;
    }
  }

  // ------------------------------------------------------------ Schnellöffner (Strg+P, in der App auch von überall)
  // hide: Das Fenster war versteckt, als das Tastenkürzel kam, und verschwindet danach wieder.
  function openQuick(hide = false) {
    const d = $('quickDialog');
    if (d.open) { $('quickInput').select(); return; }
    // Über einer laufenden Rückfrage oder Ersteinrichtung nichts Neues öffnen
    if (document.querySelector('dialog[open]')) return;
    closeCalendar();
    state.quick = { ids: [], at: 0, hide };
    $('quickInput').value = '';
    renderQuick();
    d.showModal();
    $('quickInput').focus();
    if (Date.now() - state.lastLoad > 10000) load(false, true).then(renderQuick);
  }

  function quickMatches() {
    const terms = fold($('quickInput').value).split(/\s+/).filter(Boolean);
    const found = [];
    for (const p of state.projects) {
      if (p.hidden || p.missing) continue;
      let score = matchScore(p, terms);
      if (score < 0) continue;
      const name = fold(p.name);
      if (terms.length && name.startsWith(terms[0])) score += 50;
      found.push({ p, score });
    }
    const changedAt = (p) => Date.parse(p.lastModified) || 0;
    found.sort((a, b) => b.score - a.score || Boolean(b.p.pinned) - Boolean(a.p.pinned)
      || (a.p.status === 'fertig') - (b.p.status === 'fertig') || changedAt(b.p) - changedAt(a.p));
    return { terms, list: found.slice(0, QUICK_MAX).map((x) => x.p) };
  }

  function renderQuick() {
    if (!state.quick) return;
    const { terms, list } = quickMatches();
    const before = state.quick.ids[state.quick.at];
    state.quick.ids = list.map((p) => p.id);
    state.quick.at = Math.max(0, state.quick.ids.indexOf(before));
    $('quickList').replaceChildren(...list.map((p, i) => {
      const li = el('li', 'quick-item');
      li.id = `quick-${i}`;
      li.setAttribute('role', 'option');
      const dot = el('span', p.category ? 'dot' : 'dot dot-none');
      if (p.category) dot.style.setProperty('--c', catColor(p.category) || '#a39a8e');
      const name = el('span', 'quick-name');
      name.appendChild(highlight(p.name, terms));
      li.append(dot, name, el('span', 'quick-desc', p.description || ''));
      li.addEventListener('mousedown', (e) => e.preventDefault());    // Fokus bleibt im Eingabefeld
      li.addEventListener('click', (e) => { state.quick.at = i; runQuick(e); });
      return li;
    }));
    $('quickEmpty').hidden = list.length > 0;
    markQuick();
  }

  function markQuick() {
    const items = [...$('quickList').children];
    items.forEach((li, i) => li.setAttribute('aria-selected', String(i === state.quick.at)));
    const cur = items[state.quick.at];
    if (cur) $('quickInput').setAttribute('aria-activedescendant', cur.id);
    else $('quickInput').removeAttribute('aria-activedescendant');
  }

  // Enter: VS Code, mit Strg/⌘: Ordner, mit Umschalt: Details
  async function runQuick(e) {
    const { ids, at, hide } = state.quick;
    const id = ids[at];
    if (!id) return;
    const details = e.shiftKey;
    const target = e.ctrlKey || e.metaKey ? 'folder' : 'vscode';
    state.quick.hide = false;            // sonst verschwindet das Fenster schon beim Schließen des Dialogs
    $('quickDialog').close();
    if (details) { openPanel(id); return; }
    if (await openTarget(id, target) && hide) hideWindow();
  }

  function hideWindow() {
    if (TAURI) TAURI.invoke('hide_window').catch(() => {});
  }

  // ------------------------------------------------------------ Tastenkürzel von überall (nur in der App)
  function hotkeyPref() {
    try {
      const v = localStorage.getItem(HOTKEY_KEY);
      return HOTKEYS.includes(v) ? v : '';
    } catch {
      return '';
    }
  }

  function hotkeyLabel(v) {
    const names = PLATFORM === 'mac'
      // Zeichen und Name der Taste: Die Zeichen allein kennt nicht jeder
      ? { Ctrl: 'control ⌃', Alt: 'option ⌥', Shift: 'shift ⇧', Space: t('key.space') }
      : { Ctrl: t('key.ctrl'), Alt: 'Alt', Shift: t('key.shift'), Space: t('key.space') };
    return v.split('+').map((k) => names[k] || k).join(PLATFORM === 'mac' ? ' + ' : '+');
  }

  // Meldet das Kürzel beim System an ('' = aus). Solange es an ist, läuft das Programm nach dem Schließen weiter.
  function setHotkey(v) {
    return TAURI.invoke('set_hotkey', { shortcut: v || null, open: t('tray.open'), quit: t('tray.quit') });
  }

  function renderHotkey() {
    const v = hotkeyPref();
    $('hotkeySelect').replaceChildren(option('', t('hotkey.off')), ...HOTKEYS.map((k) => option(k, hotkeyLabel(k))));
    $('hotkeySelect').value = v;
    $('quitApp').hidden = !v;
  }

  async function changeHotkey() {
    const v = $('hotkeySelect').value;
    $('hotkeyError').textContent = '';
    try {
      await setHotkey(v);
      try { localStorage.setItem(HOTKEY_KEY, v); } catch { /* gilt dann bis zum Beenden */ }
    } catch {
      $('hotkeyError').textContent = t('hotkey.taken', { k: hotkeyLabel(v) });
    }
    renderHotkey();
  }

  function startHotkey() {
    const v = hotkeyPref();
    if (v) setHotkey(v).catch(() => toast(t('hotkey.taken', { k: hotkeyLabel(v) }), 'error', 8000));
  }

  // ------------------------------------------------------------ Detail-Panel
  function openPanel(id, opener) {
    const p = findProject(id);
    if (!p) return;
    if (state.current && state.current !== id) { commitPendingEdit(); flushSave(); }
    state.current = id;
    state.draft = cloneMeta(p);
    state.lastFocus = opener || document.activeElement;

    showPanelPath(p);
    $('panelMissing').hidden = !p.missing;
    $('panelRelocate').hidden = p.source !== 'manual';
    setSaveState('');
    $('desc').value = state.draft.description;
    $('notes').value = state.draft.notes;
    const link = state.linkInput[id] || {};
    $('linkTitle').value = link.title || '';
    $('linkUrl').value = link.url || '';
    renderCatSel();
    renderSegments();
    renderDeadlineHint();
    renderDescCount();
    renderNotesCount();
    renderLinks();
    renderPanelTodos();
    renderStart(p);
    loadCandidates(p);
    updatePanelMeta();
    renderDangerZone(p);

    const panel = $('panel');
    const backdrop = $('backdrop');
    panel.hidden = false;
    backdrop.hidden = false;
    void panel.offsetWidth;            // Reflow, damit die Einblend-Animation startet
    panel.classList.add('open');
    backdrop.classList.add('open');
    panel.querySelector('.panel-body').scrollTop = 0;
    $('desc').focus({ preventScroll: true });
  }

  function showPanelPath(p) {
    $('panelTitle').textContent = p.name;
    $('panelTitle').title = p.path;
    $('panelPath').textContent = p.path;
  }

  function closePanel() {
    if (!state.current) return;
    commitPendingEdit();
    flushSave();
    const id = state.current;
    state.current = null;
    state.draft = null;

    const panel = $('panel');
    const backdrop = $('backdrop');
    panel.classList.remove('open');
    backdrop.classList.remove('open');
    const hide = () => {
      if (state.current) return;      // inzwischen wieder geöffnet
      panel.hidden = true;
      backdrop.hidden = true;
    };
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    setTimeout(hide, reduce ? 0 : 220);

    const back = document.querySelector(`#grid [data-id="${CSS.escape(id)}"][data-act="open"]`);
    if (back) back.focus({ preventScroll: true });
    else if (state.lastFocus && document.contains(state.lastFocus)) state.lastFocus.focus();
  }

  function updatePanelMeta() {
    const p = findProject(state.current);
    if (!p) return;
    $('panelModified').textContent = p.missing
      ? t('panel.missing')
      : t('panel.modified', { t: modifiedText(p), d: modifiedTooltip(p) });
    $('panelOpenFolder').disabled = p.missing;
    $('panelOpenCode').disabled = p.missing;
  }

  function renderDangerZone(p) {
    const hideBtn = $('panelHide');
    hideBtn.textContent = t(p.hidden ? 'panel.unhide' : 'panel.hide');
    hideBtn.title = t(p.hidden ? 'panel.unhideTitle' : 'panel.hideTitle');
    const del = $('panelDelete');
    const hint = $('dangerHint');
    if (p.isDashboard) {
      del.hidden = true;
      hint.textContent = t('danger.self');
    } else if (p.source === 'manual') {
      del.hidden = false;
      $('panelDeleteLabel').textContent = t('panel.removeFromDash');
      hint.textContent = t('danger.removeHint');
    } else {
      del.hidden = false;
      $('panelDeleteLabel').textContent = t('panel.delete');
      hint.textContent = t('danger.deleteHint');
    }
  }

  function renderCatSel() {
    if (!state.draft) return;
    const sel = $('catSel');
    sel.replaceChildren(
      option('', t('cat.none')),
      ...categories().map((c) => option(c.name, c.name)),
      option(CAT_NEW, t('panel.newCategory')),
    );
    sel.value = state.draft.category || '';
  }

  function renderSegments() {
    buildSegments($('segStatus'), STATUS_KEYS.map((k) => [k, statusLabel(k)]), state.draft.status, (v) => { state.draft.status = v; changed(); });
    buildSegments($('segPriority'), PRIO_KEYS.map((k) => [k, prioLabel(k)]), state.draft.priority, (v) => { state.draft.priority = v; changed(); });
  }

  function buildSegments(container, options, value, onPick) {
    const buttons = options.map(([v, label]) => {
      const b = el('button', 'segment', label);
      b.type = 'button';
      b.dataset.v = v;
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(v === value));
      b.tabIndex = v === value ? 0 : -1;
      b.addEventListener('click', () => pick(v, false));
      return b;
    });
    function pick(v, focus) {
      for (const b of buttons) {
        const on = b.dataset.v === v;
        b.setAttribute('aria-checked', String(on));
        b.tabIndex = on ? 0 : -1;
        if (on && focus) b.focus();
      }
      onPick(v);
    }
    container.onkeydown = (e) => {
      const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
      if (!(e.key in keys)) return;
      e.preventDefault();
      const idx = buttons.findIndex((b) => b.getAttribute('aria-checked') === 'true');
      const next = buttons[(idx + keys[e.key] + buttons.length) % buttons.length];
      pick(next.dataset.v, true);
    };
    container.replaceChildren(...buttons);
  }

  function renderDeadlineHint() {
    const hint = $('deadlineHint');
    const info = deadlineInfo(state.draft.deadline, state.draft.status);
    const btn = $('deadline');
    btn.replaceChildren(icon('calendar'), el('span', null, info ? info.date : t('todo.dueAdd')));
    btn.setAttribute('aria-label', `${t('panel.deadline')}: ${info ? info.date : t('todo.dueAdd')}`);
    btn.classList.toggle('is-empty', !info);
    $('deadlineClear').hidden = !info;
    hint.className = 'hint' + (info && info.cls && info.cls !== 'done' ? ` ${info.cls}` : '');
    hint.textContent = info ? info.text : t('deadline.none');
  }

  function renderDescCount() {
    $('descCount').textContent = `${$('desc').value.length} / ${MAX_DESC}`;
  }

  function renderNotesCount() {
    const n = $('notes').value.length;
    $('notesCount').textContent = t('panel.notesCount', { n: fmtNum.format(n), max: fmtNum.format(20000) });
  }

  function renderLinks() {
    const ul = $('linkList');
    const links = state.draft.links;
    if (links.length === 0) {
      ul.replaceChildren(el('li', 'empty-links', t('panel.linksEmpty')));
      return;
    }
    ul.replaceChildren(...links.map((l, i) => {
      const li = el('li');
      const a = el('a', null, l.title || l.url);
      a.href = l.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.title = l.url;
      a.addEventListener('click', (e) => {
        e.preventDefault();
        openLink(l.url);
      });
      const del = el('button', 'icon-btn');
      del.type = 'button';
      del.setAttribute('aria-label', t('panel.linkDelete', { t: l.title || l.url }));
      del.title = t('common.delete');
      del.appendChild(icon('close'));
      del.addEventListener('click', () => {
        const id = state.current;
        state.draft.links.splice(i, 1);
        renderLinks();
        changed();
        undoToast(id, t('link.deleted', { t: l.title || l.url }), (now) => restoreLink(now, l, i));
        const items = ul.querySelectorAll('.icon-btn');
        (items[Math.min(i, items.length - 1)] || $('linkTitle')).focus();
      });
      li.append(a, del);
      return li;
    }));
  }

  function restoreLink(id, link, i) {
    const open = state.current === id && state.draft;
    const p = findProject(id);
    const links = reinsert(open ? state.draft.links : p.links || [], [[link, i]]);
    if (links.length > MAX_LINKS) { toast(t('link.max', { n: MAX_LINKS })); return; }
    if (open) {
      state.draft.links = links;
      renderLinks();
      changed();
      return;
    }
    // Panel inzwischen zu: direkt speichern
    p.links = links;
    render();
    queueSave(id, { links });
  }

  async function openLink(url) {
    const id = state.current;
    try {
      await flushSave();                       // Link muss gespeichert sein
      await api('POST', '/api/open', { id, target: 'link', url });
    } catch (e) {
      if (!TAURI && /^https?:/i.test(url)) window.open(url, '_blank', 'noopener');   // Ersatz: neues Fenster
      else toast(e.message);
    }
  }

  function addLink(e) {
    e.preventDefault();
    let url = $('linkUrl').value.trim();
    let title = $('linkTitle').value.trim();
    if (!url) { toast(t('link.needUrl')); $('linkUrl').focus(); return; }
    if (!/^[a-z][a-z0-9+.-]*:/i.test(url) && /^[^\s/]+\.[^\s/]+/.test(url)) url = `https://${url}`;
    if (!URL_RE.test(url)) {
      toast(t('link.invalid'));
      $('linkUrl').focus();
      return;
    }
    if (state.draft.links.length >= MAX_LINKS) { toast(t('link.max', { n: MAX_LINKS })); return; }
    if (!title) {
      try { title = new URL(url).hostname || url; } catch { title = url; }
    }
    state.draft.links.push({ title: title.slice(0, 200), url });
    $('linkTitle').value = '';
    $('linkUrl').value = '';
    delete state.linkInput[state.current];
    renderLinks();
    changed();
    $('linkTitle').focus();
  }

  // ------------------------------------------------------------ Startziel
  function renderStart(p) {
    const s = p.start;
    state.startType = s ? s.type : 'none';
    $('startFileInput').value = s && s.type === 'file' ? s.value : '';
    $('startUrlInput').value = s && s.type === 'url' ? s.value : '';
    buildSegments($('segStart'), START_KEYS.map((k) => [k, t(`start.${k}`)]), state.startType, (v) => {
      state.startType = v;
      showStartRows();
      if (v === 'none') saveStart(null);
      else if (v === 'file' && $('startFileInput').value.trim()) saveStart({ type: 'file', value: $('startFileInput').value.trim() });
      else if (v === 'url' && $('startUrlInput').value.trim()) saveStart({ type: 'url', value: normalizeUrl($('startUrlInput').value) });
      else setStartMsg(t(v === 'file' ? 'start.pickFile' : 'start.enterUrl'));
    });
    showStartRows();
    if (s && !p.startExists && !p.missing) setStartMsg(t('start.gone'), 'err');
    else setStartMsg('');
  }

  function showStartRows() {
    $('startFile').hidden = state.startType !== 'file';
    $('startUrl').hidden = state.startType !== 'url';
    $('startTest').disabled = state.startType === 'none';
  }

  function setStartMsg(text, cls = '') {
    const m = $('startMsg');
    m.textContent = text;
    m.className = `hint ${cls}`;
  }

  function normalizeUrl(v) {
    v = v.trim();
    if (v && !/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) {
      v = (/^(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(v) ? 'http://' : 'https://') + v;
    }
    return v;
  }

  async function loadCandidates(p) {
    const sel = $('startCand');
    sel.replaceChildren(option('', t('start.cand')));
    if (p.missing) return;
    try {
      const res = await api('GET', `/api/start-candidates?id=${encodeURIComponent(p.id)}`);
      if (state.current !== p.id) return;
      const c = res.candidates || [];
      sel.replaceChildren(option('', c.length ? t('start.candCount', { n: c.length }) : t('start.candNone')), ...c.map((f) => option(f, f)));
    } catch { /* Vorschläge sind nur eine Hilfe */ }
  }

  function saveStart(start) {
    const id = state.current;
    if (!id) return Promise.resolve();
    setStartMsg('…');
    return enqueue(async () => {
      try {
        const updated = await api('PUT', '/api/project', { id, start });
        const p = findProject(id);
        if (p && updated) { p.start = updated.start; p.startExists = updated.startExists; }
        // Ein früher gescheitertes Startziel ist damit überholt und darf beim nächsten Versuch nicht mehr mitkommen
        const { start: outdated, ...rest } = state.unsaved.get(id) || {};
        if (Object.keys(rest).length) state.unsaved.set(id, rest);
        else state.unsaved.delete(id);
        saveWorked();
        if (state.current === id) {
          if (updated.start && updated.start.type === 'file') $('startFileInput').value = updated.start.value;
          setStartMsg(start ? t('save.ok') : t('start.noneSet'), start ? 'ok' : '');
        }
        render();
      } catch (e) {
        if (state.current === id) setStartMsg(t('save.failedWith', { e: e.message }), 'err');
        if (isTransient(e)) {
          state.unsaved.set(id, { ...state.unsaved.get(id), start });
          saveFailed(id, e);
        }
      }
    });
  }

  // Feld geleert: gespeichertes Ziel dieses Typs entfernen
  function clearStart(type) {
    const p = findProject(state.current);
    if (p && p.start && p.start.type === type) saveStart(null);
  }

  async function testStart() {
    const id = state.current;
    if (!id) return;
    await flushSave();
    await state.saveChain;
    const p = findProject(id);
    // Gespeichert ist evtl. noch ein Ziel des anderen Typs (Umschalten speichert erst mit einem Wert)
    if (!p || !p.start || p.start.type !== state.startType) { setStartMsg(t('start.needValid'), 'err'); return; }
    openTarget(id, 'start');
  }

  // ------------------------------------------------------------ Automatisch speichern
  function setSaveState(text, cls = '') {
    const s = $('saveState');
    s.textContent = text;
    s.className = `save-state ${cls}`;
  }

  function changed(typing = false) {
    // Karte sofort aktualisieren (beim Tippen nach einer kurzen Pause), Server etwas später
    const p = findProject(state.current);
    if (p) Object.assign(p, cloneMeta(state.draft));
    renderDeadlineHint();
    if (typing) renderSoon(); else render();
    setSaveState('…');
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(flushSave, SAVE_DELAY);
  }

  function flushSave() {
    if (state.saveTimer === null) return state.saveChain;
    clearTimeout(state.saveTimer);
    state.saveTimer = null;
    if (!state.current || !state.draft) return state.saveChain;
    return queueSave(state.current, cloneMeta(state.draft));
  }

  function queueSave(id, fields) {
    state.unsaved.set(id, { ...state.unsaved.get(id), ...fields });
    return enqueue(() => saveNow(id));
  }

  async function saveNow(id) {
    const fields = state.unsaved.get(id);
    if (!fields) return;                     // hat ein früherer Durchgang schon mitgespeichert
    let updated;
    try {
      updated = await api('PUT', '/api/project', { id, ...fields });
    } catch (e) {
      saveFailed(id, e);
      return;
    }
    // Inzwischen dazugekommene Änderungen bleiben offen, dafür ist schon ein weiterer Durchgang eingereiht
    if (state.unsaved.get(id) === fields) state.unsaved.delete(id);
    state.rejected.delete(id);
    state.lost.delete(id);
    const p = findProject(id);
    if (p && updated) {
      // Falls inzwischen weiter getippt oder auf der Karte ein To-do geändert wurde: Stand der Oberfläche behalten
      Object.assign(p, updated, cloneMeta(p));
      render();
    }
    if (state.current === id) {
      if ('start' in fields) setStartMsg(fields.start ? t('save.ok') : t('start.noneSet'), fields.start ? 'ok' : '');
      setSaveState(t('save.ok'), 'ok');
      clearTimeout(saveNow.fade);
      saveNow.fade = setTimeout(() => { if ($('saveState').textContent === t('save.ok')) setSaveState(''); }, 2500);
    }
    saveWorked();
  }

  // Speichern klappt wieder: Entwarnung, sobald nichts mehr offen ist
  function saveWorked() {
    if (state.saveTrouble && !state.unsaved.size) {
      state.saveTrouble = false;
      toast(t('save.recovered'), 'info', 4000);
    }
    state.retryDelay = RETRY_DELAY;
  }

  // Die Änderungen bleiben in state.unsaved, bis sie gespeichert sind; nur Abgelehntes lohnt keinen neuen Versuch
  function saveFailed(id, e) {
    if (state.current === id) setSaveState(t('save.failed'), 'err');
    if (e.code === 'project_not_found') {
      // Ordner weg oder umbenannt: neu laden, load() ordnet zu oder meldet es
      if (!state.lost.has(id)) load();
      return;
    }
    const fields = state.unsaved.get(id);
    if (e.code === 'category_unknown' && fields && fields.category) {
      // Kategorie inzwischen gelöscht: den Rest trotzdem speichern
      const { category, ...rest } = fields;
      const p = findProject(id);
      if (p) p.category = null;
      if (state.current === id && state.draft) { state.draft.category = null; renderCatSel(); }
      state.unsaved.set(id, rest);
      enqueue(() => saveNow(id));
      return;
    }
    if (!isTransient(e)) {
      state.unsaved.delete(id);
      state.rejected.add(id);
      toast(t('save.failedToast', { e: e.message }));
      return;
    }
    // Eine Meldung reicht, auch wenn es mehrmals nicht klappt
    if (!state.saveTrouble) toast(t('save.retrying', { e: e.message }), 'error', 8000);
    state.saveTrouble = true;
    scheduleRetry();
  }

  function scheduleRetry() {
    if (state.retryTimer !== null) return;
    state.retryTimer = setTimeout(retryUnsaved, state.retryDelay);
    if (state.saveTrouble) state.retryDelay = Math.min(state.retryDelay * 2, RETRY_MAX);
  }

  function retryUnsaved() {
    clearTimeout(state.retryTimer);
    state.retryTimer = null;
    for (const id of state.unsaved.keys()) if (findProject(id)) enqueue(() => saveNow(id));
  }

  // Alles speichern, was offen ist, auch angefangene Felder und zuvor Fehlgeschlagenes
  async function saveAll() {
    commitPendingEdit();
    retryUnsaved();
    flushSave();
    let chain;
    do {
      chain = state.saveChain;
      await chain;
    } while (chain !== state.saveChain);
  }

  // Namen der Projekte, bei denen etwas nicht gespeichert ist
  function unsavedNames() {
    return [...new Set([...state.unsaved.keys(), ...state.rejected])].map((id) => (findProject(id) || { name: leafName(id) }).name);
  }

  // Projekt ist weg (gelöscht oder entfernt): nichts mehr speichern
  function dropProject(id) {
    if (state.current === id) closePanel();
    for (const x of [state.unsaved, state.rejected, state.lost]) x.delete(id);
    state.projects = state.projects.filter((x) => x.id !== id);
  }

  // ------------------------------------------------------------ Rückfrage-Dialog
  // text: String oder Liste aus Strings und [String, 'strong']
  function confirmAction({ title, text, ok = t('common.ok'), cancel = t('common.cancel'), danger = false, action }) {
    closeCalendar();
    $('confirmTitle').textContent = title;
    const box = $('confirmText');
    box.replaceChildren(...(Array.isArray(text) ? text : [text]).map((part) => (
      Array.isArray(part) ? el('strong', null, part[0]) : document.createTextNode(part))));
    $('confirmError').textContent = '';
    const okBtn = $('confirmOk');
    okBtn.textContent = ok;
    okBtn.className = danger ? 'btn btn-danger-solid' : 'btn btn-accent';
    okBtn.disabled = false;
    $('confirmCancel').textContent = cancel;
    $('confirmDialog').classList.toggle('dialog-danger', danger);
    state.confirmAction = action;
    $('confirmDialog').showModal();
    $('confirmCancel').focus();        // sichere Wahl vorausgewählt
  }

  async function runConfirm(e) {
    e.preventDefault();
    const action = state.confirmAction;
    if (!action) { $('confirmDialog').close(); return; }
    const okBtn = $('confirmOk');
    const label = okBtn.textContent;
    // Was läuft, lässt sich nicht mehr abbrechen: Dialog so lange offen halten
    const lock = (on) => { state.confirmBusy = on; okBtn.disabled = on; $('confirmCancel').disabled = on; };
    lock(true);
    okBtn.textContent = t('common.wait');
    $('confirmError').textContent = '';
    try {
      await action();
      lock(false);
      state.confirmAction = null;
      $('confirmDialog').close();
    } catch (err) {
      lock(false);
      $('confirmError').textContent = (err && err.message) || String(err);
      okBtn.textContent = label;
    }
  }

  // ------------------------------------------------------------ Ausblenden / Entfernen / Löschen
  async function toggleHidden(id) {
    const p = findProject(id);
    if (!p) return;
    const hide = !p.hidden;
    try {
      flushSave();
      await enqueue(async () => {
        const updated = await api('POST', '/api/project/hide', { id, hidden: hide });
        p.hidden = updated.hidden;
      });
      if (state.current === id) renderDangerZone(p);
      if (hide && !state.view.showHidden && state.current === id) closePanel();
      render();
      toast(t(hide ? 'hide.toast' : 'unhide.toast', { n: p.name }), 'info', 3500);
    } catch (e) {
      toast(e.message);
    }
  }

  function confirmRemove(id) {
    const p = findProject(id);
    if (!p) return;
    confirmAction({
      title: t('remove.title'),
      text: t('remove.text', { name: p.name, path: p.path }),
      ok: t('common.remove'),
      action: async () => {
        flushSave();
        await enqueue(async () => {
          await api('POST', '/api/manual/remove', { id });
          dropProject(id);
          state.settings.manualPaths = (state.settings.manualPaths || []).filter((x) => x !== id);
        });
        render();
        if ($('settingsDialog').open) renderSettings();
        toast(t('remove.toast', { n: p.name }), 'info', 3500);
      },
    });
  }

  function confirmDelete(id) {
    const p = findProject(id);
    if (!p) return;
    confirmAction({
      title: t('delete.title'),
      text: t('delete.text', { path: p.path }),
      ok: t('delete.ok'),
      danger: true,
      action: async () => {
        flushSave();
        await enqueue(async () => {
          await api('POST', '/api/project/delete', { id });
          dropProject(id);
        });
        render();
        toast(t('delete.toast', { n: p.name }), 'info', 4000);
      },
    });
  }

  // ------------------------------------------------------------ Ordnerauswahl
  async function pickFolder(input, btn) {
    btn.disabled = true;
    try {
      const res = await api('POST', '/api/pick-folder', { initial: input.value.trim().replace(/^"+|"+$/g, '') });
      if (res && res.path) {
        input.value = res.path;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    } catch (e) {
      toast(t('pick.failed', { e: e.message }));
    } finally {
      btn.disabled = false;
      input.focus();
    }
  }

  // "Als Pfad kopieren" im Explorer liefert Anführungszeichen mit
  function stripQuotes(input) {
    const v = input.value;
    const clean = v.trim().replace(/^"+|"+$/g, '');
    if (clean !== v) input.value = clean;
  }

  // ------------------------------------------------------------ Neues Projekt anlegen
  function folderNameProblem(name) {
    if (!name) return t('name.empty');
    if (name.length > 100) return t('name.long');
    const bad = { win: /[<>:"/\\|?*\u0000-\u001f]/, mac: /[/:\u0000]/, linux: /[/\u0000]/ }[PLATFORM];
    if (bad.test(name)) return t('name.chars');
    if (name.startsWith('.')) return t('name.dot');
    // Nur Windows: kein Punkt/Leerzeichen am Ende, reservierte Gerätenamen
    if (PLATFORM === 'win' && /[. ]$/.test(name)) return t('name.end');
    if (PLATFORM === 'win' && /^(CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(\..*)?$/i.test(name)) return t('name.reserved');
    return '';
  }

  function setNewError(text) {
    $('newError').textContent = text;
    $('newName').setAttribute('aria-invalid', String(Boolean(text)));
  }

  function openNewDialog() {
    if (state.current) closePanel();
    const roots = state.settings.scanRoots || [];
    $('newName').value = '';
    $('newOld').hidden = true;
    setNewError('');
    $('newRootWrap').hidden = roots.length < 2;
    $('newRoot').replaceChildren(...roots.map((r) => option(r, r)));
    $('newHint').textContent = roots.length === 0
      ? t('new.noRoot')
      : roots.length === 1 ? t('new.inRoot', { r: roots[0] }) : t('new.inChosen');
    $('newSubmit').disabled = roots.length === 0;
    $('newDialog').showModal();
    $('newName').focus();
  }

  // oldData: Antwort auf die Frage nach Angaben eines früheren Ordners mit diesem Namen ('keep' oder 'discard')
  async function createProject(oldData) {
    const name = $('newName').value.trim();
    const problem = folderNameProblem(name);
    if (problem) { setNewError(problem); $('newName').focus(); return; }
    const submit = $('newSubmit');
    submit.disabled = true;
    try {
      const body = { name };
      if (!$('newRootWrap').hidden) body.root = $('newRoot').value;
      if (oldData) body.oldData = oldData;
      const created = await enqueue(() => api('POST', '/api/projects', body));
      $('newDialog').close();
      await load();
      toast(t('new.toast', { n: created.name }), 'info', 2500);
      const card = revealProject(created.id);
      openPanel(created.id, card && card.querySelector('.card-title'));
    } catch (err) {
      if (err.code === 'old_data') {
        setNewError('');
        $('newOldText').textContent = err.message;
        $('newOld').hidden = false;
        $('newOldKeep').focus();
        return;
      }
      setNewError(err.message);
      $('newName').focus();
    } finally {
      submit.disabled = false;
    }
  }

  // ------------------------------------------------------------ Projekt hinzufügen (vorhandener Ordner)
  function addMode() {
    return document.querySelector('input[name="addMode"]:checked').value;
  }

  function openAddDialog() {
    if (state.current) closePanel();
    $('addPath').value = '';
    $('addDesc').value = '';
    $('addError').textContent = '';
    $('addPath').setAttribute('aria-invalid', 'false');
    document.querySelector('input[name="addMode"][value="project"]').checked = true;
    $('addCat').replaceChildren(option('', t('cat.none')), ...categories().map((c) => option(c.name, c.name)));
    $('addExtra').hidden = false;
    $('addSubmit').disabled = false;
    $('addDialog').showModal();
    $('addPath').focus();
  }

  async function submitAdd(e) {
    e.preventDefault();
    stripQuotes($('addPath'));
    const path = $('addPath').value.trim();
    const err = $('addError');
    if (!path) { err.textContent = t('add.needPath'); $('addPath').focus(); return; }
    const submit = $('addSubmit');
    submit.disabled = true;
    try {
      if (addMode() === 'project') {
        const body = { path };
        if ($('addCat').value) body.category = $('addCat').value;
        if ($('addDesc').value.trim()) body.description = $('addDesc').value.trim();
        const added = await enqueue(() => api('POST', '/api/manual', body));
        $('addDialog').close();
        await load();
        revealProject(added.id);
        toast(t('add.toast', { n: added.name }), 'info', 3000);
      } else {
        const before = new Set(state.projects.map((p) => p.id));
        await saveRoots((roots) => [...roots, path]);
        $('addDialog').close();
        await load();
        const added = state.projects.filter((p) => !before.has(p.id)).length;
        toast(t('add.scanToast', { n: added }), 'info', 3500);
      }
    } catch (ex) {
      err.textContent = ex.message;
      $('addPath').setAttribute('aria-invalid', 'true');
      $('addPath').focus();
    } finally {
      submit.disabled = false;
    }
  }

  // ------------------------------------------------------------ Pfad ändern (fehlender Ordner)
  function openRelocate(id) {
    const p = findProject(id);
    if (!p) return;
    if (state.current) closePanel();
    state.relocateId = id;
    $('pathHint').replaceChildren(document.createTextNode(t('path.before')), el('strong', null, p.path));
    $('pathInput').value = '';
    $('pathError').textContent = '';
    $('pathDialog').showModal();
    $('pathInput').focus();
  }

  async function submitRelocate(e) {
    e.preventDefault();
    stripQuotes($('pathInput'));
    const path = $('pathInput').value.trim();
    if (!path) { $('pathError').textContent = t('path.need'); return; }
    const btn = $('pathSubmit');
    btn.disabled = true;
    try {
      const updated = await enqueue(() => api('POST', '/api/manual/relocate', { id: state.relocateId, path }));
      $('pathDialog').close();
      await load();
      revealProject(updated.id);
      toast(t('path.toast', { p: updated.path }), 'info', 3000);
    } catch (ex) {
      $('pathError').textContent = ex.message;
    } finally {
      btn.disabled = false;
    }
  }

  // ------------------------------------------------------------ Neue Kategorie (Dialog)
  function openCatDialog(done) {
    state.catDialogDone = done;
    state.catDialogColor = nextFreeColor();
    $('catName').value = '';
    $('catError').textContent = '';
    buildSwatches($('catColors'), state.catDialogColor, (c) => { state.catDialogColor = c; });
    $('catDialog').showModal();
    $('catName').focus();
  }

  async function submitCatDialog(e) {
    e.preventDefault();
    const name = $('catName').value.trim();
    if (!name) { $('catError').textContent = t('cat.needName'); return; }
    try {
      await saveCategories((list) => [...list, { name, color: state.catDialogColor }]);
      const done = state.catDialogDone;
      state.catDialogDone = null;
      $('catDialog').close();
      if (done) done(name);
      toast(t('cat.toast', { n: name }), 'info', 2000);
    } catch (ex) {
      $('catError').textContent = ex.message;
    }
  }

  // ------------------------------------------------------------ Einstellungen
  function saveRoots(change) {
    return enqueue(async () => {
      const res = await api('PUT', '/api/settings/scanroots', { scanRoots: change(state.settings.scanRoots || []) });
      state.settings = res.settings;
    });
  }

  function openSettings() {
    if (state.current) closePanel();
    $('rootInput').value = '';
    $('rootError').textContent = '';
    $('catNewName').value = '';
    $('catEditError').textContent = '';
    $('dataError').textContent = '';
    state.newCatColor = nextFreeColor();
    $('orphanError').textContent = '';
    renderSettings();
    loadOrphans();
    $('settingsDialog').showModal();
  }

  // ------------------------------------------------------------ Angaben ohne Ordner
  // Angaben zu Ordnern, die es nicht mehr gibt und die das Backend nicht selbst wiedererkannt hat
  async function loadOrphans() {
    try {
      const chain = state.saveChain;
      await chain;
      state.orphans = (await api('GET', '/api/orphans')).orphans || [];
    } catch (e) {
      state.orphans = null;       // PowerShell-Version kennt das nicht: Abschnitt bleibt weg
      if (e.code !== 'unknown_api') $('orphanError').textContent = e.message;
    }
    renderOrphans();
  }

  function renderOrphans() {
    const list = state.orphans;
    $('orphanSection').hidden = !list && !$('orphanError').textContent;
    const targets = state.projects.filter((p) => !p.missing).sort((a, b) => collator.compare(a.name, b.name));
    const names = new Map();
    for (const p of targets) names.set(p.name, (names.get(p.name) || 0) + 1);
    $('orphanList').replaceChildren(...(list && list.length ? list.map((o) => {
      const li = el('li');
      const info = el('div', 'orphan-info');
      const parts = [
        o.description,
        o.hasNotes && t('orphan.notes'),
        o.todos && t('orphan.todos', { n: o.todos }),
        o.links && t('orphan.links', { n: o.links }),
      ].filter(Boolean);
      info.append(el('span', 'orphan-name', o.name), el('span', 'set-path', o.path), el('span', 'hint', parts.join(' · ')));
      li.appendChild(info);
      if (!o.parentExists) {
        const tag = el('span', 'tag warn', t('tag.unreachable'));
        tag.title = t('orphan.offline');
        li.appendChild(tag);
      }
      const sel = el('select', 'select');
      sel.setAttribute('aria-label', t('orphan.target', { n: o.name }));
      sel.append(option('', t('orphan.choose')), ...targets.map((p) => option(p.id, names.get(p.name) > 1 ? `${p.name} (${p.path})` : p.name)));
      const assign = el('button', 'btn btn-small', t('orphan.assign'));
      assign.type = 'button';
      assign.disabled = true;
      sel.addEventListener('change', () => { assign.disabled = !sel.value; });
      assign.addEventListener('click', () => {
        const p = findProject(sel.value);
        if (p) confirmAssign(o, p);
      });
      const del = el('button', 'btn btn-small btn-danger', t('common.delete'));
      del.type = 'button';
      del.addEventListener('click', () => confirmAction({
        title: t('orphan.deleteTitle'),
        text: t('orphan.deleteText', { path: o.path }),
        ok: t('common.delete'),
        danger: true,
        action: async () => {
          await enqueue(() => api('POST', '/api/orphans/delete', { path: o.path }));
          await loadOrphans();
        },
      }));
      const actions = el('div', 'orphan-actions');
      actions.append(sel, assign, del);
      li.appendChild(actions);
      return li;
    }) : [el('li', 'empty-row', t('orphan.none'))]));
  }

  function confirmAssign(o, p) {
    confirmAction({
      title: t('orphan.assignTitle'),
      text: t('orphan.assignText', { from: o.name, to: p.name }),
      ok: t('orphan.assign'),
      action: async () => {
        await enqueue(() => api('POST', '/api/orphans/assign', { from: o.path, to: p.id }));
        await load();
        await loadOrphans();
        toast(t('orphan.assigned', { n: p.name }), 'info', 3500);
      },
    });
  }

  async function openDataDir() {
    try { await api('POST', '/api/open-data', {}); } catch (e) { toast(e.message); }
  }

  // ------------------------------------------------------------ Export / Import
  async function exportData() {
    $('dataError').textContent = '';
    try {
      // Eben noch geändert (z. B. eine Kategorie umbenannt)? Das gehört mit in die Sicherung
      await state.saveChain;
      const name = `projectdeck-${todayYMD()}.json`;
      // In der App: „Speichern unter“-Dialog (Downloads funktionieren im App-Fenster nicht zuverlässig)
      if (TAURI) {
        const res = await api('POST', '/api/export-file', { name });
        if (res.path) toast(t('export.toastPath', { path: res.path }), 'info', 5000);
        return;
      }
      const data = await api('GET', '/api/export');
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      const a = el('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      toast(t('export.toast', { name }), 'info', 5000);
    } catch (e) {
      $('dataError').textContent = e.message;
    }
  }

  // Fehler erscheinen dort, wo der Import angestoßen wurde (Einstellungen oder Ersteinrichtung)
  async function importFile(file) {
    const errEl = $(state.importErr || 'dataError');
    errEl.textContent = '';
    let parsed;
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      errEl.textContent = t('import.notJson', { name: file.name });
      return;
    }
    // Offensichtlich falsche Dateien gleich melden, ohne Rückfrage (der Server prüft trotzdem)
    const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
    if (isObj(parsed) && 'app' in parsed && !['projectdeck', 'projekt-dashboard'].includes(parsed.app)) {
      errEl.textContent = t('err.import_wrong_app');
      return;
    }
    const data = isObj(parsed) && 'app' in parsed ? parsed.data : parsed;
    if (!isObj(data) || !('settings' in data || 'projects' in data)) {
      errEl.textContent = t('err.import_invalid');
      return;
    }
    const projects = data && typeof data === 'object' && data.projects && typeof data.projects === 'object' ? data.projects : {};
    confirmAction({
      title: t('import.title'),
      text: t('import.text', { name: file.name, n: Object.keys(projects).length }),
      ok: t('import.ok'),
      danger: true,
      action: async () => {
        flushSave();
        const res = await enqueue(async () => {
          const r = await api('POST', '/api/import', parsed);
          // Der Import ersetzt alles, auch noch nicht Gespeichertes
          for (const x of [state.unsaved, state.rejected, state.lost]) x.clear();
          return r;
        });
        if ($('welcomeDialog').open) $('welcomeDialog').close();
        await load();
        if ($('settingsDialog').open) { renderSettings(); loadOrphans(); }
        toast(t('import.toast', { n: res.projects }), 'info', 4000);
      },
    });
  }

  // ------------------------------------------------------------ Ersteinrichtung
  // Erscheint, solange noch nichts gespeichert ist (Server meldet firstRun).
  function welcomeSuggestion() {
    const def = state.settings.defaultScanRoot;
    const roots = state.settings.scanRoots || [];
    const found = state.projects.filter((p) => p.source === 'scan').length;
    return { def, found, show: Boolean(def) && roots.length === 1 && roots[0] === def && found > 0 };
  }

  function renderWelcome() {
    const { def, found, show } = welcomeSuggestion();
    $('welcomeSuggest').hidden = !show;
    $('welcomeSuggestPath').textContent = def || '';
    $('welcomeSuggestCount').textContent = t('welcome.found', { n: found });
    const lbl = $('welcomeOtherLabel');
    lbl.dataset.i18n = show ? 'welcome.other' : 'welcome.otherOnly';
    lbl.textContent = t(lbl.dataset.i18n);
    $('welcomeBroken').hidden = !state.brokenFile;
    $('welcomeBrokenText').textContent = t('welcome.broken', { file: state.brokenFile });
  }

  function openWelcome() {
    state.welcomeShown = true;
    $('welcomeInput').value = '';
    $('welcomeError').textContent = '';
    renderWelcome();
    $('welcomeDialog').showModal();
    ($('welcomeSuggest').hidden ? $('welcomeInput') : $('welcomeUseSuggest')).focus();
  }

  async function finishWelcome(scanRoots, btn) {
    $('welcomeError').textContent = '';
    btn.disabled = true;
    try {
      await saveRoots(() => scanRoots);
      $('welcomeDialog').close();
      await load();
      if (scanRoots.length) toast(t('welcome.done'), 'info', 3500);
    } catch (e) {
      $('welcomeError').textContent = e.message;
    } finally {
      btn.disabled = false;
    }
  }

  function renderSettings() {
    renderHotkey();
    if (postponed(renderSettings)) return;
    const roots = state.settings.scanRoots || [];
    const unreachable = new Set(state.warnings.map((w) => w.path));
    const rootList = $('rootList');
    rootList.replaceChildren(...roots.map((r) => {
      const li = el('li');
      li.appendChild(el('span', 'set-path', r));
      if (unreachable.has(r)) li.appendChild(el('span', 'tag warn', t('tag.unreachable')));
      const b = el('button', 'btn btn-small', t('common.remove'));
      b.type = 'button';
      b.addEventListener('click', () => confirmAction({
        title: t('settings.rootRemoveTitle'),
        text: t('settings.rootRemoveText', { path: r }),
        ok: t('common.remove'),
        action: async () => {
          await saveRoots((now) => now.filter((x) => x !== r));
          await load();
          renderSettings();
        },
      }));
      li.appendChild(b);
      return li;
    }));
    $('rootEmpty').hidden = roots.length > 0;

    const manual = state.settings.manualPaths || [];
    $('manualList').replaceChildren(...(manual.length ? manual.map((m) => {
      const li = el('li');
      li.appendChild(el('span', 'set-path', m));
      const p = findProject(m);
      if (p && p.missing) li.appendChild(el('span', 'tag warn', t('tag.missing')));
      if (p && p.hidden) li.appendChild(el('span', 'tag', t('tag.hidden')));
      const b = el('button', 'btn btn-small', t('common.remove'));
      b.type = 'button';
      b.disabled = !p;
      b.addEventListener('click', () => confirmRemove(m));
      li.appendChild(b);
      return li;
    }) : [el('li', 'empty-row', t('settings.manualEmpty'))]));

    const counts = new Map();
    for (const p of state.projects) if (p.category) counts.set(p.category, (counts.get(p.category) || 0) + 1);
    const cats = categories();
    const keep = catEditFocus();
    $('catEditList').replaceChildren(...(cats.length ? cats.map((c, i) => {
      const li = el('li');
      const sw = el('div', 'swatches small');
      sw.setAttribute('role', 'radiogroup');
      sw.setAttribute('aria-label', t('cat.colorOf', { n: c.name }));
      buildSwatches(sw, c.color, (color) => {
        if (color === c.color) return;
        saveCategories((list) => list.map((x, k) => (k === i ? { ...x, color } : x))).catch((ex) => { $('catEditError').textContent = ex.message; renderSettings(); });
      }, true);
      const input = el('input');
      input.type = 'text';
      input.maxLength = 40;
      input.value = c.name;
      input.setAttribute('aria-label', t('cat.nameOf', { n: c.name }));
      let sent = c.name;
      const commit = () => {
        const n = input.value.trim();
        if (!n) { input.value = c.name; return; }
        if (n === sent) return;
        sent = n;
        $('catEditError').textContent = '';
        saveCategories((list) => list.map((x, k) => (k === i ? { name: n, color: x.color, from: c.name } : x)), [[c.name, n]])
          .then(() => toast(t('cat.renamed', { n }), 'info', 2000))
          .catch((ex) => { $('catEditError').textContent = ex.message; input.value = c.name; sent = c.name; });
      };
      input.addEventListener('change', commit);
      // Nach dem Neuaufbau der Liste übernommener Text löst kein change mehr aus
      input.addEventListener('blur', commit);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
      const n = counts.get(c.name) || 0;
      const del = el('button', 'btn btn-small btn-danger', t('common.delete'));
      del.type = 'button';
      del.addEventListener('click', async () => {
        // Eben noch umbenannt? Erst speichern lassen, dann mit dem neuen Namen fragen
        await state.saveChain;
        const cat = categories()[i];
        if (!cat || $('confirmDialog').open) return;
        confirmAction({
          title: t('cat.deleteTitle'),
          text: t('cat.deleteText', { name: cat.name, n }),
          ok: t('common.delete'),
          danger: true,
          action: () => saveCategories((list) => list.filter((x) => x.name !== cat.name)),
        });
      });
      li.append(sw, input, el('span', 'count', t('count.projects', { n })), del);
      return li;
    }) : [el('li', 'empty-row', t('cat.empty'))]));
    if (keep) keep();

    if (!state.newCatColor || cats.some((c) => c.color === state.newCatColor)) state.newCatColor = nextFreeColor();
    buildSwatches($('catNewColors'), state.newCatColor, (color) => { state.newCatColor = color; });
  }

  // Fokus und angefangener Name überstehen das Neuzeichnen der Kategorienliste
  function catEditFocus() {
    const list = $('catEditList');
    const a = document.activeElement;
    const li = a && a.closest('#catEditList > li');
    if (!li) return null;
    const row = [...list.children].indexOf(li);
    const fields = (x) => [...x.querySelectorAll('button, input')];
    const n = fields(li).indexOf(a);
    const edit = a.matches('input') && { value: a.value, from: a.selectionStart, to: a.selectionEnd };
    return () => {
      const target = list.children[row] && fields(list.children[row])[n];
      if (!target) return;
      if (edit) {
        target.value = edit.value;
        target.setSelectionRange(edit.from, edit.to);
      }
      target.focus({ preventScroll: true });
    };
  }

  async function addRoot(e) {
    e.preventDefault();
    stripQuotes($('rootInput'));
    const path = $('rootInput').value.trim();
    if (!path) { $('rootError').textContent = t('path.need'); return; }
    try {
      await saveRoots((roots) => [...roots, path]);
      $('rootInput').value = '';
      $('rootError').textContent = '';
      await load();
      renderSettings();
      toast(t('settings.rootAdded'), 'info', 2000);
    } catch (ex) {
      $('rootError').textContent = ex.message;
    }
  }

  async function addCategoryFromSettings(e) {
    e.preventDefault();
    const name = $('catNewName').value.trim();
    if (!name) { $('catEditError').textContent = t('cat.needName'); return; }
    try {
      await saveCategories((list) => [...list, { name, color: state.newCatColor }]);
      $('catNewName').value = '';
      $('catEditError').textContent = '';
      state.newCatColor = nextFreeColor();
      renderSettings();
      $('catNewName').focus();
    } catch (ex) {
      $('catEditError').textContent = ex.message;
    }
  }

  // ------------------------------------------------------------ Heartbeat
  // Nur für den PowerShell-Server: Er beendet sich, wenn keine Lebenszeichen mehr kommen. Die App braucht das nicht.
  function startHeartbeat() {
    // Demo von einer statischen Seite: kein Server, der Lebenszeichen braucht
    if (TAURI || (DEMO && !['localhost', '127.0.0.1'].includes(location.hostname))) return;
    // Im Worker, damit Edge den Takt bei minimiertem Fenster nicht drosselt
    const url = `${location.origin}/api/heartbeat`;
    const code = `
      const u = ${JSON.stringify(url)};
      async function beat() {
        try {
          const r = await fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', cache: 'no-store' });
          postMessage(r.ok);
        } catch (e) { postMessage(false); }
      }
      beat();
      setInterval(beat, 5000);`;
    try {
      const worker = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
      worker.onmessage = (e) => setConnected(e.data === true);
      worker.onerror = () => { worker.terminate(); heartbeatFallback(); };
    } catch {
      heartbeatFallback();
    }
  }

  function heartbeatFallback() {
    const beat = () => api('POST', '/api/heartbeat', {}).then(() => setConnected(true), () => setConnected(false));
    beat();
    setInterval(beat, 5000);
  }

  // ------------------------------------------------------------ Ereignisse
  function bind() {
    watchPointer();
    // Höhe der Kopfzeile für die klebende Seitenleiste
    const topbar = document.querySelector('.topbar');
    const setTop = () => document.documentElement.style.setProperty('--topbar-h', `${topbar.offsetHeight}px`);
    new ResizeObserver(setTop).observe(topbar);
    setTop();

    const search = $('search');
    search.value = state.view.search;
    let searchTimer = null;
    const applySearch = () => {
      state.view.search = search.value;
      saveView();
      render();
    };
    search.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(applySearch, 100);
    });
    search.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (search.value) { search.value = ''; clearTimeout(searchTimer); applySearch(); }
        else search.blur();
      }
    });

    $('filter').addEventListener('click', (e) => {
      const chip = e.target.closest('.chip');
      if (!chip) return;
      state.view.status = chip.dataset.status;
      saveView();
      render();
    });

    $('catList').addEventListener('click', (e) => {
      const b = e.target.closest('.cat-item');
      if (!b) return;
      state.view.cat = b.dataset.cat;
      saveView();
      render();
    });
    $('catSelect').addEventListener('change', (e) => {
      state.view.cat = e.target.value;
      saveView();
      render();
    });
    $('manageCats').addEventListener('click', openSettings);

    // Schnellöffner
    $('quickInput').addEventListener('input', () => { state.quick.at = 0; state.quick.ids = []; renderQuick(); });
    $('quickInput').addEventListener('keydown', (e) => {
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      const n = state.quick ? state.quick.ids.length : 0;
      if (step && n) {
        e.preventDefault();
        state.quick.at = (state.quick.at + step + n) % n;
        markQuick();
      } else if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        runQuick(e);
      }
    });
    $('quickDialog').addEventListener('close', () => {
      if (state.quick && state.quick.hide) hideWindow();
      state.quick = null;
    });
    $('hotkeySelect').addEventListener('change', changeHotkey);
    $('quitApp').addEventListener('click', () => TAURI.invoke('quit_app').catch((e) => toast(String(e))));

    $('exportBtn').addEventListener('click', exportData);
    // Den Datenordner öffnen kann nur die App
    for (const n of document.querySelectorAll('[data-app-only]')) n.hidden = !TAURI;
    for (const id of ['openData', 'welcomeOpenData']) $(id).addEventListener('click', openDataDir);
    $('importBtn').addEventListener('click', () => { state.importErr = 'dataError'; $('importFile').click(); });

    // Ersteinrichtung
    $('welcomeUseSuggest').addEventListener('click', (e) => finishWelcome([welcomeSuggestion().def], e.currentTarget));
    $('welcomeSkip').addEventListener('click', (e) => finishWelcome([], e.currentTarget));
    $('welcomeImport').addEventListener('click', () => { state.importErr = 'welcomeError'; $('importFile').click(); });
    $('welcomeForm').addEventListener('submit', (e) => {
      e.preventDefault();
      stripQuotes($('welcomeInput'));
      const path = $('welcomeInput').value.trim();
      if (!path) { $('welcomeError').textContent = t('path.need'); $('welcomeInput').focus(); return; }
      finishWelcome([path], $('welcomeUseOther'));
    });
    $('importFile').addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';           // dieselbe Datei soll erneut wählbar sein
      if (f) importFile(f);
    });

    // Sprache: sofort umschalten, Wahl im Browser-Speicher merken
    const langSel = $('langSelect');
    langSel.value = langPref();
    langSel.addEventListener('change', () => {
      try { localStorage.setItem(LANG_KEY, langSel.value); } catch { /* egal */ }
      setupLang();
      applyStaticTexts();
      render();
      renderSettings();
      renderOrphans();
      if (TAURI && hotkeyPref()) setHotkey(hotkeyPref()).catch(() => {});     // Texte im Symbol-Menü
      if (state.current) { updatePanelMeta(); renderCatSel(); renderSegments(); renderDeadlineHint(); renderNotesCount(); renderLinks(); }
      if ($('welcomeDialog').open) renderWelcome();
    });

    $('groupToggle').addEventListener('change', (e) => { state.view.group = e.target.checked; saveView(); render(); });
    $('hiddenToggle').addEventListener('change', (e) => { state.view.showHidden = e.target.checked; saveView(); render(); });

    const sort = $('sort');
    sort.value = state.view.sort;
    sort.addEventListener('change', () => {
      state.view.sort = sort.value;
      saveView();
      render();
    });

    $('refresh').addEventListener('click', () => load(true));
    $('newProject').addEventListener('click', openNewDialog);
    $('addProject').addEventListener('click', openAddDialog);
    $('openSettings').addEventListener('click', openSettings);

    // Dialoge: Schließen-Buttons und Klick auf den abgedunkelten Hintergrund
    for (const d of document.querySelectorAll('dialog')) {
      // Nur schließen, wenn der Klick auch auf dem Hintergrund begann (nicht beim Markieren von Text im Feld)
      let downOnBackdrop = false;
      d.addEventListener('mousedown', (e) => { downOnBackdrop = e.target === d; });
      d.addEventListener('click', (e) => {
        if (d === $('confirmDialog') && state.confirmBusy) return;
        if (e.target === d && downOnBackdrop) d.close();
        const c = e.target.closest('[data-close]');
        if (c && d.contains(c)) d.close();
      });
    }
    $('settingsDialog').addEventListener('close', () => load());
    $('catDialog').addEventListener('close', () => { state.catDialogDone = null; if (state.current) renderCatSel(); });

    // "Durchsuchen …"-Buttons
    for (const b of document.querySelectorAll('[data-browse]')) {
      b.addEventListener('click', () => pickFolder($(b.dataset.browse), b));
    }
    for (const id of ['addPath', 'pathInput', 'rootInput', 'welcomeInput']) {
      $(id).addEventListener('input', () => {
        stripQuotes($(id));
        $(id).setAttribute('aria-invalid', 'false');
      });
    }

    $('newForm').addEventListener('submit', (e) => { e.preventDefault(); createProject(); });
    $('newOldKeep').addEventListener('click', () => createProject('keep'));
    $('newOldDiscard').addEventListener('click', () => createProject('discard'));
    $('newName').addEventListener('input', () => { setNewError(''); $('newOld').hidden = true; });
    $('newRoot').addEventListener('change', () => { $('newOld').hidden = true; });
    $('addForm').addEventListener('submit', submitAdd);
    $('addForm').addEventListener('change', (e) => {
      if (e.target.name === 'addMode') {
        $('addExtra').hidden = addMode() !== 'project';
        $('addError').textContent = '';
      }
    });
    $('pathForm').addEventListener('submit', submitRelocate);
    $('catForm').addEventListener('submit', submitCatDialog);
    $('rootForm').addEventListener('submit', addRoot);
    $('catNewForm').addEventListener('submit', addCategoryFromSettings);
    $('confirmForm').addEventListener('submit', runConfirm);
    $('confirmCancel').addEventListener('click', () => $('confirmDialog').close());
    // close kommt verzögert: Ist der Dialog schon wieder offen, gehört die Aktion zur neuen Frage
    $('confirmDialog').addEventListener('close', () => { if (!$('confirmDialog').open) state.confirmAction = null; });
    const stayOpen = (e) => { if (state.confirmBusy) e.preventDefault(); };
    $('confirmDialog').addEventListener('cancel', stayOpen);
    $('confirmDialog').addEventListener('keydown', (e) => { if (e.key === 'Escape') stayOpen(e); });

    $('grid').addEventListener('click', (e) => {
      if (e.target.closest('.todo-zone')) return;     // To-do-Liste regelt ihre Klicks selbst
      const btn = e.target.closest('button[data-act]');
      if (btn && btn.dataset.act !== 'open') {
        const { id, act } = btn.dataset;
        if (act === 'relocate') openRelocate(id);
        else if (act === 'remove') confirmRemove(id);
        else if (act === 'pin') togglePin(id);
        else openTarget(id, act);
        return;
      }
      const card = e.target.closest('.card');
      if (card) openPanel(card.dataset.project, card.querySelector('.card-title'));
    });

    // Detail-Panel
    $('panelClose').addEventListener('click', closePanel);
    $('backdrop').addEventListener('click', closePanel);
    $('panelOpenFolder').addEventListener('click', () => state.current && openTarget(state.current, 'folder'));
    $('panelOpenCode').addEventListener('click', () => state.current && openTarget(state.current, 'vscode'));
    $('panelHide').addEventListener('click', () => state.current && toggleHidden(state.current));
    $('panelDelete').addEventListener('click', () => {
      const p = findProject(state.current);
      if (!p) return;
      if (p.source === 'manual') confirmRemove(p.id); else confirmDelete(p.id);
    });
    $('panelRelocate').addEventListener('click', () => state.current && openRelocate(state.current));
    $('copyPath').addEventListener('click', async () => {
      const text = $('panelPath').textContent;
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        const r = document.createRange();
        r.selectNodeContents($('panelPath'));
        const s = getSelection();
        s.removeAllRanges();
        s.addRange(r);
        document.execCommand('copy');
        s.removeAllRanges();
      }
      toast(t('panel.copied'), 'info', 1500);
    });

    $('desc').addEventListener('input', (e) => {
      state.draft.description = e.target.value.replace(/[\r\n\t]+/g, ' ');
      renderDescCount();
      changed(true);
    });
    $('catSel').addEventListener('change', (e) => {
      const v = e.target.value;
      if (v === CAT_NEW) {
        e.target.value = state.draft.category || '';
        openCatDialog((name) => {
          if (!state.draft) return;
          state.draft.category = name;
          renderCatSel();
          changed();
        });
        return;
      }
      state.draft.category = v || null;
      changed();
    });
    const setDeadline = (v) => {
      state.draft.deadline = v;
      changed();
    };
    $('deadline').addEventListener('click', (e) => {
      const btn = e.currentTarget;
      if (calendar && calendar.anchor === btn) closeCalendar(true);
      else openCalendar(btn, { value: state.draft.deadline, label: t('panel.deadline'), onPick: setDeadline, alignLeft: true });
    });
    $('deadlineClear').addEventListener('click', () => {
      setDeadline(null);
      $('deadline').focus();            // der Knopf „Entfernen“ ist jetzt weg
    });
    $('notes').addEventListener('input', (e) => {
      state.draft.notes = e.target.value;
      renderNotesCount();
      changed(true);
    });
    $('linkForm').addEventListener('submit', addLink);
    $('linkForm').addEventListener('input', () => {
      state.linkInput[state.current] = { title: $('linkTitle').value, url: $('linkUrl').value };
    });

    // Startziel: Speichern erst bei "change" (Verlassen des Feldes / Enter), nicht bei jedem Tastendruck
    $('startCand').addEventListener('change', (e) => {
      if (!e.target.value) return;
      $('startFileInput').value = e.target.value;
      e.target.value = '';
      saveStart({ type: 'file', value: $('startFileInput').value });
    });
    $('startFileInput').addEventListener('change', (e) => {
      const v = e.target.value.trim().replace(/^"+|"+$/g, '');
      if (v) saveStart({ type: 'file', value: v });
      else clearStart('file');
    });
    $('startUrlInput').addEventListener('change', (e) => {
      const v = normalizeUrl(e.target.value);
      e.target.value = v;
      if (v) saveStart({ type: 'url', value: v });
      else clearStart('url');
    });
    for (const id of ['startFileInput', 'startUrlInput']) {
      $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } });
    }
    $('startTest').addEventListener('click', async () => {
      // Erst ein noch nicht übernommenes Feld speichern
      const active = document.activeElement;
      if (active === $('startFileInput') || active === $('startUrlInput')) active.blur();
      await testStart();
    });

    document.addEventListener('keydown', () => { state.lastInput = Date.now(); }, true);
    document.addEventListener('keydown', (e) => {
      // Strg+P: Schnellöffner (sonst käme der Druckdialog der WebView)
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        openQuick();
        return;
      }
      // Offene Dialoge regeln Esc und Tab selbst
      if (document.querySelector('dialog[open]')) return;
      // Strg+Z holt zuletzt Gelöschtes zurück; in Textfeldern bleibt es beim normalen Rückgängig. Ausnahme: leere
      // Felder, in die der Fokus nach dem Löschen von selbst springt.
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z' && state.undo.length) {
        const a = document.activeElement;
        const isText = a.matches('textarea, select, input:not([type="checkbox"])');
        if (!isText || (!a.value && a.matches('[data-act="todo-new"], #linkTitle'))) {
          e.preventDefault();
          state.undo[state.undo.length - 1].run();
          return;
        }
      }
      if (e.key === 'Escape' && state.current) {
        e.preventDefault();
        closePanel();
        return;
      }
      // Fokus im Panel halten (Dialog)
      if (e.key === 'Tab' && state.current) {
        const focusables = [...$('panel').querySelectorAll('button, input, textarea, select, a[href], [tabindex="0"]')]
          .filter((n) => !n.disabled && n.tabIndex >= 0 && n.offsetParent !== null);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        return;
      }
      // "/" oder Strg+K springt ins Suchfeld
      const inField = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
      const ctrlK = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k';
      if (!state.current && (ctrlK || (e.key === '/' && !inField))) {
        e.preventDefault();
        search.focus();
        search.select();
      }
    });

    // Beim Zurückkehren ins Fenster neu scannen (höchstens alle 10 s)
    window.addEventListener('focus', () => {
      if (Date.now() - state.lastLoad > 10000 && !document.querySelector('dialog[open]')) load();
    });

    // In der App: Beim Schließen hält Rust das Fenster offen, bis hier gespeichert ist (main.rs, CloseGuard).
    // Erst wenn das Zuhören steht, meldet sich die Oberfläche an (close_guard); sonst schließt das Fenster sofort.
    if (TAURI && window.__TAURI__.event) {
      window.__TAURI__.event.listen('projectdeck://close-requested', closeWindow).then(() => TAURI.invoke('close_guard')).catch(() => {});
      window.__TAURI__.event.listen('projectdeck://quick-open', (e) => openQuick(Boolean(e.payload && e.payload.hidden)))
        .then(startHotkey).catch(() => {});
    }

    // Speichern nicht verlieren, wenn das Fenster geschlossen wird (Browser; in der App siehe oben)
    window.addEventListener('pagehide', () => {
      commitPendingEdit();
      if (state.saveTimer !== null && state.current && state.draft) {
        clearTimeout(state.saveTimer);
        state.saveTimer = null;
        state.unsaved.set(state.current, { ...state.unsaved.get(state.current), ...cloneMeta(state.draft) });
      }
      for (const [id, fields] of state.unsaved) {
        if (TAURI || DEMO) { api('PUT', '/api/project', { id, ...fields }).catch(() => {}); continue; }
        fetch('/api/project', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, ...fields }),
          keepalive: true,
        }).catch(() => {});
      }
    });
    // Klappt das Speichern gerade nicht, fragt der Browser vor dem Schließen nach
    window.addEventListener('beforeunload', (e) => { if (!TAURI && state.saveTrouble && state.unsaved.size) e.preventDefault(); });

    // Relative Zeitangaben aktuell halten
    setInterval(() => { render(); if (state.current) updatePanelMeta(); }, 60000);
  }

  // ------------------------------------------------------------ Fenster schließen (nur in der App)
  async function closeWindow() {
    // Ab jetzt entscheidet die Oberfläche; ohne diese Antwort schließt Rust nach kurzer Zeit selbst
    TAURI.invoke('close_ack').catch(() => {});
    if (state.closing) return;
    state.closing = true;
    let done = false;
    try {
      await Promise.race([
        saveAll().then(() => { done = true; }),
        new Promise((resolve) => { setTimeout(resolve, CLOSE_WAIT); }),
      ]);
    } catch { /* dann ist done false */ }
    state.closing = false;
    const close = () => TAURI.invoke('close_ready');
    const names = unsavedNames();
    // Läuft gerade eine bestätigte Aktion (z. B. ein Update), ist kein Platz für eine Frage
    if ((done && !names.length) || state.confirmBusy) { close().catch(() => {}); return; }
    if ($('confirmDialog').open) $('confirmDialog').close();
    TAURI.invoke('show_window').catch(() => {});     // beim Beenden aus dem Symbol-Menü kann es versteckt sein
    confirmAction({
      title: t('close.title'),
      text: names.length ? t('close.text', { names: names.join(', ') }) : t('close.textBusy'),
      ok: t('close.ok'),
      cancel: t('close.stay'),
      danger: true,
      action: close,
    });
  }

  // ------------------------------------------------------------ Updates (nur in der App)
  // Prüft einmal nach dem Start auf ein neues Release und fragt vor dem Installieren.
  // Fehler (offline, kein Release) bleiben still.
  async function checkForUpdate() {
    let info;
    try { info = await TAURI.invoke('update_check'); } catch { return; }
    if (!info || info.version === state.offered) return;
    state.offered = info.version;
    offerUpdate(info);
  }

  // Nicht mitten in einer Eingabe oder über einem offenen Dialog fragen
  function offerUpdate(info) {
    if (document.querySelector('dialog[open]') || calendar || Date.now() - state.lastInput < 15000) {
      setTimeout(() => offerUpdate(info), 5000);
      return;
    }
    confirmAction({
      title: t('update.title'),
      text: t('update.text', { version: info.version }),
      ok: t('update.ok'),
      action: async () => {
        // Danach startet das Programm neu
        await saveAll();
        const names = unsavedNames();
        if (names.length) throw new Error(t('update.unsaved', { names: names.join(', ') }));
        toast(t('update.installing'), 'info', 10000);
        await TAURI.invoke('update_install');
      },
    });
  }

  // ------------------------------------------------------------ Start
  applyStaticTexts();
  $('demoBadge').hidden = !DEMO;
  bind();
  render();
  load(false, true);
  startHeartbeat();
  if (TAURI) {
    setTimeout(checkForUpdate, 5000);
    setInterval(checkForUpdate, DAY);      // läuft das Programm im Hintergrund weiter, sonst nie
  }
})();
