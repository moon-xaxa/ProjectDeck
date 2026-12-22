// Demo-Modus: ein Schein-Server im Browser mit erfundenen Projekten.
// Aktiv mit ?demo in der Adresse oder wenn die Seite nicht vom lokalen Server kommt (z. B. GitHub Pages).
// Nichts verlässt den Browser; Änderungen gelten nur bis zum Neuladen.
'use strict';

(() => {
  const PALETTE = ['#e0a84f', '#e07b5a', '#d58aa0', '#b48ec9', '#8fa6c9', '#7fb3a3', '#a8b86a', '#c9a27e'];
  const STATUS = ['idee', 'aktiv', 'pausiert', 'fertig'];
  const PRIO = ['hoch', 'mittel', 'niedrig'];

  // Dasselbe System wie die Oberfläche (app.js setzt data-platform, bevor es create() aufruft)
  function platform() {
    const set = document.documentElement.dataset.platform;
    if (set) return set;
    const p = ((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || navigator.userAgent || '').toLowerCase();
    if (/mac|iphone|ipad/.test(p)) return 'mac';
    if (/linux|x11|bsd/.test(p)) return 'linux';
    return 'win';
  }

  // Erfundene Inhalte; Zeiten relativ zu jetzt, damit Deadlines immer passen
  const TEXT = {
    de: {
      root: { win: 'D:\\Projekte', mac: '/Users/demo/Projekte', linux: '/home/demo/Projekte' },
      other: { win: 'E:\\USB-Stick', mac: '/Volumes/USB-Stick', linux: '/media/demo/USB-Stick' },
      cats: ['Arbeit', 'Uni', 'Privat'],
      projects: [
        ['Wetter-App', 'Privat', 'Kleine Wetteranzeige für den Desktop', 'aktiv', 'hoch', 5, 2, 'Idee: Hintergrund passend zum Wetter', 'README.md'],
        ['Bachelorarbeit', 'Uni', 'Thema: Energieverbrauch von Webseiten', 'aktiv', 'hoch', 21, 20, 'Kapitel 3 überarbeiten\nLiteratur ergänzen', 'kapitel-3.md'],
        ['Kunden-Website', 'Arbeit', 'Neue Seite für eine Bäckerei', 'aktiv', 'mittel', 2, 0.5, '', 'index.html'],
        ['Rechnungs-Tool', 'Arbeit', 'Rechnungen als PDF erzeugen', 'aktiv', 'mittel', -1, 50, 'Steuersatz prüfen', 'rechnung.py'],
        ['Haushaltsbuch', 'Privat', 'Ausgaben pro Monat im Blick', 'pausiert', 'mittel', null, 24 * 12, '', 'daten.csv'],
        ['Rezeptsammlung', null, '', 'idee', 'niedrig', null, 24 * 30, 'Vielleicht als kleine Web-App?', 'ideen.txt'],
        ['Statistik-Übungen', 'Uni', 'Übungsblätter 1 bis 12', 'fertig', 'mittel', -10, 24 * 9, '', 'blatt-12.ipynb'],
        ['Foto-Backup', 'Privat', 'Fotos vom Handy automatisch sichern', 'idee', 'mittel', null, 24 * 40, '', 'backup.py'],
      ],
      hidden: ['Alte Spiele', 'Spiele aus der Schulzeit'],
      missing: ['Musik-Projekt', 'Liegt auf dem USB-Stick'],
      orphan: ['Blog-Entwurf', 'Ordner wurde gelöscht, die Notizen sind noch da', 'Themenliste für die ersten Beiträge'],
      link: 'Entwurf',
      // To-dos je Projekt (Index wie oben): [Text, erledigt, fällig in Tagen]
      todos: {
        0: [['Radar-Karte einbauen', false, 3], ['Icons für die Nacht zeichnen', false], ['Standort automatisch erkennen', true], ['Einstellungen speichern', true]],
        1: [['Kapitel 3 überarbeiten', false, 0], ['Literaturliste ergänzen', false, 14], ['Messungen wiederholen', false], ['Gliederung mit Betreuer klären', true]],
        3: [['Steuersatz prüfen', false, -2]],
        6: [['Blatt 12 abgeben', true]],
      },
    },
    en: {
      root: { win: 'D:\\Projects', mac: '/Users/demo/Projects', linux: '/home/demo/Projects' },
      other: { win: 'E:\\USB drive', mac: '/Volumes/USB drive', linux: '/media/demo/USB drive' },
      cats: ['Work', 'Studies', 'Personal'],
      projects: [
        ['Weather app', 'Personal', 'Small weather widget for the desktop', 'aktiv', 'hoch', 5, 2, 'Idea: background that matches the weather', 'README.md'],
        ['Thesis', 'Studies', 'Topic: energy use of websites', 'aktiv', 'hoch', 21, 20, 'Rework chapter 3\nAdd sources', 'chapter-3.md'],
        ['Client website', 'Work', 'New site for a bakery', 'aktiv', 'mittel', 2, 0.5, '', 'index.html'],
        ['Invoice tool', 'Work', 'Create invoices as PDF', 'aktiv', 'mittel', -1, 50, 'Check the tax rate', 'invoice.py'],
        ['Budget tracker', 'Personal', 'Monthly spending at a glance', 'pausiert', 'mittel', null, 24 * 12, '', 'data.csv'],
        ['Recipe collection', null, '', 'idee', 'niedrig', null, 24 * 30, 'Maybe as a small web app?', 'ideas.txt'],
        ['Statistics exercises', 'Studies', 'Exercise sheets 1 to 12', 'fertig', 'mittel', -10, 24 * 9, '', 'sheet-12.ipynb'],
        ['Photo backup', 'Personal', 'Back up phone photos automatically', 'idee', 'mittel', null, 24 * 40, '', 'backup.py'],
      ],
      hidden: ['Old games', 'Games from school days'],
      missing: ['Music project', 'Lives on the USB drive'],
      orphan: ['Blog draft', 'Folder was deleted, the notes are still here', 'Topics for the first posts'],
      link: 'Draft',
      todos: {
        0: [['Add a radar map', false, 3], ['Draw night icons', false], ['Detect location automatically', true], ['Save settings', true]],
        1: [['Rework chapter 3', false, 0], ['Add sources', false, 14], ['Repeat measurements', false], ['Agree on outline with supervisor', true]],
        3: [['Check the tax rate', false, -2]],
        6: [['Hand in sheet 12', true]],
      },
    },
  };

  class DemoError extends Error {
    constructor(status, code, params = {}) { super(code); this.status = status; this.code = code; this.params = params; }
  }

  function create(lang) {
    const L = TEXT[lang] || TEXT.en;
    const os = platform();
    const sep = os === 'win' ? '\\' : '/';
    const root = L.root[os];
    const join = (a, b) => a + sep + b;
    const now = Date.now();
    const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
    const day = (n) => {       // Ortszeit, sonst stimmt „heute“ kurz nach Mitternacht nicht
      const d = new Date(now);
      d.setDate(d.getDate() + n);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    const same = (a, b) => (os === 'linux' ? a === b : String(a).toLowerCase() === String(b).toLowerCase());

    const settings = {
      scanRoots: [root],
      manualPaths: [],
      hiddenPaths: [],
      categories: L.cats.map((name, i) => ({ name, color: PALETTE[[0, 4, 5][i]] })),
      palette: PALETTE,
      defaultScanRoot: root,
    };

    function project(name, base, source, extra = {}) {
      const path = join(base, name);
      return {
        id: path, name, path, source, missing: false, hidden: false, isDashboard: false,
        category: null, description: '', start: null, startExists: false,
        lastModified: iso(now - 3600000), lastModifiedFile: null, lastModifiedPartial: false, lastModifiedPending: false,
        status: 'idee', priority: 'mittel', deadline: null, notes: '', links: [], todos: [], pinned: false, files: ['start.bat', 'README.md'],
        ...extra,
      };
    }

    const projects = L.projects.map(([name, category, description, status, priority, deadline, hoursAgo, notes, file]) =>
      project(name, root, 'scan', {
        category, description, status, priority, notes,
        deadline: deadline === null ? null : day(deadline),
        lastModified: iso(now - hoursAgo * 3600000),
        lastModifiedFile: file,
      }));
    // Ein paar Extras, damit alle Zustände zu sehen sind
    projects[0].start = { type: 'file', value: os === 'win' ? 'start.bat' : 'start.sh' };
    projects[0].files = [projects[0].start.value, 'README.md'];
    projects[0].startExists = true;
    projects[0].links = [{ title: 'GitHub', url: 'https://github.com/' }];
    projects[1].links = [{ title: L.link, url: 'https://example.com/' }];
    projects[2].start = { type: 'url', value: 'http://localhost:3000' };
    projects[2].startExists = true;
    for (const [i, list] of Object.entries(L.todos)) projects[i].todos = list.map(([text, done, due]) => ({ text, done, ...(due === undefined ? {} : { due: day(due) }) }));
    projects[1].pinned = true;
    const hidden = project(L.hidden[0], root, 'scan', { description: L.hidden[1], hidden: true, lastModified: iso(now - 400 * 86400000), lastModifiedFile: 'main.c' });
    settings.hiddenPaths.push(hidden.path);
    projects.push(hidden);
    const missing = project(L.missing[0], L.other[os], 'manual', { description: L.missing[1], missing: true, lastModified: null, category: L.cats[2] });
    settings.manualPaths.push(missing.path);
    projects.push(missing);

    let orphans = [{ path: join(root, L.orphan[0]), description: L.orphan[1], notes: L.orphan[2], todos: [], links: [] }];
    const findOrphan = (path) => {
      const o = orphans.find((x) => same(x.path, path));
      if (!o) throw new DemoError(404, 'orphan_not_found');
      return o;
    };

    const find = (id) => {
      const p = projects.find((x) => same(x.id, id));
      if (!p) throw new DemoError(404, 'project_not_found');
      return p;
    };
    const findCat = (name) => settings.categories.find((c) => c.name.toLowerCase() === String(name || '').trim().toLowerCase());
    const view = (p) => { const { files, ...v } = p; return JSON.parse(JSON.stringify(v)); };
    const settingsView = () => JSON.parse(JSON.stringify(settings));
    const isAbs = (s) => (os === 'win' ? /^[A-Za-z]:[\\/]|^\\\\[^\\]+\\[^\\]+/ : /^\//).test(s);
    const leaf = (s) => s.replace(/[\\/]+$/, '').split(/[\\/]/).pop();
    const now2 = () => iso(Date.now());

    function putProject(b) {
      const p = find(b.id);
      if ('status' in b && !STATUS.includes(b.status)) throw new DemoError(400, 'invalid_status');
      if ('priority' in b && !PRIO.includes(b.priority)) throw new DemoError(400, 'invalid_priority');
      if ('deadline' in b && b.deadline !== null && b.deadline !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(b.deadline)) throw new DemoError(400, 'invalid_deadline');
      if ('category' in b && b.category && !findCat(b.category)) throw new DemoError(400, 'category_unknown', { name: b.category });
      if ('todos' in b) {
        if (!Array.isArray(b.todos)) throw new DemoError(400, 'todos_not_list');
        if (b.todos.length > 200) throw new DemoError(400, 'todos_too_many', { max: 200 });
        if (b.todos.some((x) => !x || typeof x.text !== 'string' || !x.text.trim())) throw new DemoError(400, 'todo_empty');
        if (b.todos.some((x) => x.due && !/^\d{4}-\d{2}-\d{2}$/.test(x.due))) throw new DemoError(400, 'todo_due_invalid');
      }
      if ('pinned' in b && typeof b.pinned !== 'boolean') throw new DemoError(400, 'pinned_not_bool');
      for (const k of ['status', 'priority', 'notes', 'description', 'links', 'todos', 'pinned']) if (k in b) p[k] = b[k];
      if ('deadline' in b) p.deadline = b.deadline || null;
      if ('category' in b) p.category = b.category ? findCat(b.category).name : null;
      if ('start' in b && b.start) {
        // Wie die echte Schnittstelle: Datei muss im Projekt liegen, Adresse mit http(s)://
        if (b.start.type === 'file' && !p.files.includes(b.start.value)) throw new DemoError(400, 'start_file_missing', { file: b.start.value });
        if (b.start.type === 'url' && !/^https?:\/\/\S+$/i.test(b.start.value)) throw new DemoError(400, 'start_url_invalid');
      }
      if ('start' in b) {
        p.start = b.start;
        p.startExists = Boolean(b.start && (b.start.type === 'url' || p.files.includes(b.start.value)));
      }
      p.lastModified = p.lastModified || now2();
      return view(p);
    }

    function putCategories(b) {
      if (!Array.isArray(b.categories)) throw new DemoError(400, 'categories_not_list');
      const map = new Map(settings.categories.map((c) => [c.name, null]));
      const list = [];
      for (const c of b.categories) {
        const name = String(c.name || '').trim();
        if (!name || name.length > 40) throw new DemoError(400, 'category_name_length', { max: 40 });
        if (/^(alle|ohne kategorie|all|no category)$/i.test(name)) throw new DemoError(400, 'category_reserved', { name });
        if (!PALETTE.includes(c.color)) throw new DemoError(400, 'category_color_invalid');
        if (list.some((x) => x.name.toLowerCase() === name.toLowerCase())) throw new DemoError(409, 'category_exists', { name });
        list.push({ name, color: c.color });
        const from = c.from && map.has(c.from) ? c.from : (map.has(name) ? name : null);
        if (from) map.set(from, name);
      }
      let changed = 0;
      for (const p of projects) {
        if (p.category && map.has(p.category) && map.get(p.category) !== p.category) { p.category = map.get(p.category); changed++; }
      }
      settings.categories = list;
      return { settings: settingsView(), changedProjects: changed };
    }

    async function handle(method, path, body) {
      const url = new URL(path, 'http://demo');
      const b = body || {};
      await new Promise((r) => setTimeout(r, 60));   // ein bisschen wie ein echter Server
      switch (`${method} ${url.pathname}`) {
        case 'GET /api/ping': return { app: 'projectdeck', demo: true };
        case 'POST /api/heartbeat': return { ok: true };
        case 'GET /api/projects': {
          const all = url.searchParams.get('hidden') === '1';
          return {
            projects: projects.filter((p) => all || !p.hidden).map(view),
            warnings: [], warningItems: [],
            hiddenCount: projects.filter((p) => p.hidden).length,
            firstRun: false,
            settings: settingsView(),
          };
        }
        case 'PUT /api/project': return putProject(b);
        case 'POST /api/projects': {
          const name = String(b.name || '').trim();
          if (!name) throw new DemoError(400, 'name_empty');
          const base = b.root || settings.scanRoots[0];
          if (!base) throw new DemoError(400, 'no_scan_root');
          if (projects.some((p) => same(p.path, join(base, name)))) throw new DemoError(409, 'folder_exists', { name, root: base });
          const p = project(name, base, 'scan', { lastModified: now2() });
          projects.push(p);
          return view(p);
        }
        case 'POST /api/project/hide': {
          const p = find(b.id);
          if (typeof b.hidden !== 'boolean') throw new DemoError(400, 'hidden_not_bool');
          p.hidden = b.hidden;
          settings.hiddenPaths = settings.hiddenPaths.filter((x) => !same(x, p.id));
          if (p.hidden) settings.hiddenPaths.push(p.id);
          return view(p);
        }
        case 'POST /api/project/delete': {
          const p = find(b.id);
          if (p.source !== 'scan') throw new DemoError(403, 'delete_manual');
          projects.splice(projects.indexOf(p), 1);
          return { ok: true, id: p.id };
        }
        case 'POST /api/manual': {
          const raw = String(b.path || '').trim();
          if (!raw) throw new DemoError(400, 'path_required');
          if (!isAbs(raw)) throw new DemoError(400, 'path_not_absolute');
          const full = raw.replace(/[\\/]+$/, '');
          const have = projects.find((p) => same(p.path, full));
          if (have) throw new DemoError(409, 'already_in_dashboard', { via: have.source, hidden: have.hidden });
          if (b.category && !findCat(b.category)) throw new DemoError(400, 'category_unknown', { name: b.category });
          const p = project(leaf(full), full.slice(0, full.length - leaf(full).length - 1), 'manual', {
            category: b.category ? findCat(b.category).name : null, description: String(b.description || ''), lastModified: now2(),
          });
          projects.push(p);
          settings.manualPaths.push(p.path);
          return view(p);
        }
        case 'POST /api/manual/remove': {
          const p = find(b.id);
          if (p.source !== 'manual') throw new DemoError(400, 'remove_not_manual');
          projects.splice(projects.indexOf(p), 1);
          settings.manualPaths = settings.manualPaths.filter((x) => !same(x, p.id));
          return { ok: true, id: p.id };
        }
        case 'POST /api/manual/relocate': {
          const p = find(b.id);
          if (p.source !== 'manual') throw new DemoError(400, 'relocate_not_manual');
          const full = String(b.path || '').trim().replace(/[\\/]+$/, '');
          if (!isAbs(full)) throw new DemoError(400, 'path_not_absolute');
          if (same(full, p.path)) throw new DemoError(400, 'relocate_same');
          if (projects.some((x) => same(x.path, full))) throw new DemoError(409, 'relocate_exists');
          settings.manualPaths = settings.manualPaths.map((x) => (same(x, p.id) ? full : x));
          Object.assign(p, { id: full, path: full, name: leaf(full), missing: false, lastModified: now2() });
          return view(p);
        }
        case 'GET /api/orphans': return {
          orphans: orphans.map((o) => ({
            path: o.path, name: leaf(o.path), parentExists: true, description: o.description,
            hasNotes: Boolean(o.notes), todos: o.todos.length, links: o.links.length,
          })),
        };
        case 'POST /api/orphans/assign': {
          const o = findOrphan(b.from);
          const p = find(b.to);
          p.notes = [p.notes, p.description && o.description, o.notes].filter(Boolean).join('\n\n');
          p.description = p.description || o.description;
          p.todos = [...o.todos, ...p.todos];
          p.links = [...p.links, ...o.links];
          orphans = orphans.filter((x) => x !== o);
          return view(p);
        }
        case 'POST /api/orphans/delete': {
          const o = findOrphan(b.path);
          orphans = orphans.filter((x) => x !== o);
          return { ok: true, path: o.path };
        }
        case 'PUT /api/settings/scanroots': {
          if (!Array.isArray(b.scanRoots)) throw new DemoError(400, 'scanroots_not_list');
          const next = [];
          for (const r of b.scanRoots) {
            const s = String(r).trim().replace(/[\\/]+$/, '');
            if (!isAbs(s)) throw new DemoError(400, 'path_not_absolute');
            if (next.some((x) => same(x, s))) throw new DemoError(409, 'scanroot_duplicate', { path: s });
            next.push(s);
          }
          // Projekte entfernter Scan-Ordner verschwinden; neue Scan-Ordner sind in der Demo leer
          for (let i = projects.length - 1; i >= 0; i--) {
            const p = projects[i];
            if (p.source === 'scan' && !next.some((r) => same(r, p.path.slice(0, p.path.length - p.name.length - 1)))) projects.splice(i, 1);
          }
          settings.scanRoots = next;
          return { settings: settingsView() };
        }
        case 'PUT /api/settings/categories': return putCategories(b);
        case 'GET /api/start-candidates': return { candidates: find(url.searchParams.get('id')).files.slice() };
        case 'GET /api/export': return {
          app: 'projectdeck', exportedAt: now2(),
          data: { version: 2, settings: { scanRoots: settings.scanRoots, manualPaths: settings.manualPaths, hiddenPaths: settings.hiddenPaths, categories: settings.categories },
            projects: Object.fromEntries(projects.map((p) => [p.id, { category: p.category, description: p.description, status: p.status, priority: p.priority,
              deadline: p.deadline, notes: p.notes, links: p.links, todos: p.todos, pinned: p.pinned, start: p.start }])) },
        };
        case 'POST /api/open':
        case 'POST /api/open-data':
        case 'POST /api/pick-folder':
        case 'POST /api/import':
          throw new DemoError(400, 'demo_unavailable');
        default:
          throw new DemoError(404, 'unknown_api');
      }
    }

    return { handle };
  }

  const params = new URLSearchParams(location.search);
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  const tauri = Boolean(window.__TAURI__);
  window.DashboardDemo = (params.has('demo') || (!local && !tauri)) ? { create, DemoError } : null;
})();
