// Demo-Modus: ein Schein-Server im Browser mit erfundenen Projekten.
// Aktiv mit ?demo in der Adresse oder wenn die Seite nicht vom lokalen Server kommt (z. B. GitHub Pages).
// Nichts verlässt den Browser; Änderungen gelten nur bis zum Neuladen.
// Die Oberflächentests (tests/ui) laufen dagegen: Prüfungen und Fehlercodes müssen deshalb zum echten Backend passen.
// Das vergleicht tests/demo-test.mjs mit der Referenz der Schnittstelle.
'use strict';

(() => {
  const PALETTE = ['#e0a84f', '#e07b5a', '#d58aa0', '#b48ec9', '#8fa6c9', '#7fb3a3', '#a8b86a', '#c9a27e'];
  const STATUS = ['idee', 'aktiv', 'pausiert', 'fertig'];
  const PRIO = ['hoch', 'mittel', 'niedrig'];

  // Dasselbe System wie die Oberfläche (js/constants.js setzt data-platform, bevor es create() aufruft)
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

  const bad = (code, params) => new DemoError(400, code, params);
  const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const oneLine = (v) => v.replace(/[\r\n\t]+/g, ' ').trim();
  const isDate = (v) => {
    const m = typeof v === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    if (!m || m[1] === '0000') return false;
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;      // 30. Februar gibt es nicht
  };

  // Prüfungen der Felder aus PUT /api/project, wie app/core/src/input.rs
  const FIELDS = {
    status(v) {
      if (!STATUS.includes(v)) throw bad('invalid_status');
      return v;
    },
    priority(v) {
      if (!PRIO.includes(v)) throw bad('invalid_priority');
      return v;
    },
    deadline(v) {
      if (v === null || v === '') return null;
      if (!isDate(v)) throw bad('invalid_deadline');
      return v;
    },
    notes(v) {
      if (v === null) return '';
      if (typeof v !== 'string') throw bad('notes_not_text');
      if (v.length > 20000) throw bad('notes_too_long', { max: 20000 });
      return v;
    },
    description(v) {
      if (v === null) return '';
      if (typeof v !== 'string') throw bad('desc_not_text');
      const text = oneLine(v);
      if (text.length > 200) throw bad('desc_too_long', { max: 200 });
      return text;
    },
    links(v) {
      if (v === null) return [];
      if (!Array.isArray(v)) throw bad('links_not_list');
      const list = v.map((l) => {
        if (!isObject(l)) throw bad('link_needs_fields');
        if (typeof l.url !== 'string' || typeof (l.title ?? '') !== 'string') throw bad('link_fields_not_text');
        const [title, url] = [(l.title ?? '').trim(), l.url.trim()];
        if (!/^(https?:\/\/\S+|file:[^\r\n\t]+)$/i.test(url) || url.length > 2048) throw bad('link_invalid', { url });
        if (title.length > 200) throw bad('link_title_too_long', { max: 200 });
        return { title, url };
      });
      if (list.length > 30) throw bad('links_too_many', { max: 30 });
      return list;
    },
    todos(v) {
      if (v === null) return [];
      if (!Array.isArray(v)) throw bad('todos_not_list');
      const list = v.map((x) => {
        if (!isObject(x) || typeof x.text !== 'string' || typeof (x.done ?? false) !== 'boolean') throw bad('todo_invalid');
        const text = oneLine(x.text);
        if (!text) throw bad('todo_empty');
        if (text.length > 300) throw bad('todo_too_long', { max: 300 });
        if (x.due && !isDate(x.due)) throw bad('todo_due_invalid');
        return { text, done: x.done ?? false, ...(x.due ? { due: x.due } : {}) };
      });
      if (list.length > 200) throw bad('todos_too_many', { max: 200 });
      return list;
    },
    pinned(v) {
      if (typeof v !== 'boolean') throw bad('pinned_not_bool');
      return v;
    },
  };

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
      if (typeof id !== 'string') throw bad('project_id_missing');
      const p = projects.find((x) => same(x.id, id));
      if (!p) throw new DemoError(404, 'project_not_found');
      return p;
    };
    const findCat = (name) => settings.categories.find((c) => c.name.toLowerCase() === name.trim().toLowerCase());
    const knownCat = (name) => {
      const c = findCat(name);
      if (!c) throw bad('category_unknown', { name });
      return c.name;
    };
    const view = (p) => { const { files, ...v } = p; return JSON.parse(JSON.stringify(v)); };
    const settingsView = () => JSON.parse(JSON.stringify(settings));
    const isAbs = (s) => (os === 'win' ? /^[A-Za-z]:[\\/]|^\\\\[^\\]+\\[^\\]+/ : /^\//).test(s);
    const leaf = (s) => s.replace(/[\\/]+$/, '').split(/[\\/]/).pop();
    const now2 = () => iso(Date.now());

    // Neuer Ordnerpfad, wie check_new_folder in app/core/src/paths.rs. Ob es ihn gibt, weiß die Demo nicht.
    function newFolder(raw) {
      const path = String(raw ?? '').trim().replace(/^"+|"+$/g, '').trim();
      if (!path) throw bad('path_required');
      if (!isAbs(path)) throw bad('path_not_absolute');
      const full = path.replace(/[\\/]+$/, '');
      if (!full || /^[A-Za-z]:$/.test(full)) throw bad('path_is_drive');
      const [system, wide] = {
        win: [/^[A-Z]:\\(Windows|Program Files( \(x86\))?)(\\|$)/i, /^[A-Z]:\\(Users|ProgramData)$/i],
        mac: [/^\/(System|Library|usr|bin|sbin|etc|private|dev|cores)(\/|$)/, /^\/(Users|Volumes|Applications)$/],
        linux: [/^\/(usr|etc|s?bin|lib(32|64)?|boot|proc|sys|dev|run(?!\/media\/)|snap)(\/|$)/, /^\/(home|media)$/],
      }[os];
      if (system.test(full)) throw bad('path_system');
      if (wide.test(full)) throw bad('path_too_wide');
      return full;
    }

    function checkName(raw) {
      if (raw !== null && raw !== undefined && typeof raw !== 'string') throw bad('name_not_text');
      const name = (raw || '').trim();
      if (!name) throw bad('name_empty');
      if (name.length > 100) throw bad('name_long');
      // eslint-disable-next-line no-control-regex
      if ({ win: /[<>:"/\\|?*\x00-\x1f]/, mac: /[/:\x00]/, linux: /[/\x00]/ }[os].test(name)) throw bad('name_chars');
      if (name.startsWith('.')) throw bad('name_dot');
      if (os === 'win' && name.endsWith('.')) throw bad('name_end');
      if (os === 'win' && /^(CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(\..*)?$/i.test(name)) throw bad('name_reserved');
      return name;
    }

    function readStart(raw, p) {
      if (raw === null) return null;
      if (!isObject(raw)) throw bad('start_format');
      if (typeof raw.value !== 'string') throw bad('start_value_not_text');
      const type = String(raw.type ?? '').toLowerCase();
      let value = raw.value.trim();
      if (type === 'none') return null;
      if (type === 'url') {
        if (!/^https?:\/\/[^\s/]+\S*$/i.test(value)) throw bad('start_url_invalid');
        return { type, value };
      }
      if (type !== 'file') {
        if (!value) return null;
        throw bad('start_type_invalid');
      }
      value = value.replace(/^"+|"+$/g, '').trim().replace(/[\\/]/g, sep);
      if (value.startsWith(`.${sep}`)) value = value.slice(2);
      if (value.toLowerCase().startsWith((p.path + sep).toLowerCase())) value = value.slice(p.path.length + 1);
      if (!value) throw bad('start_file_required');
      if (p.start && p.start.type === type && p.start.value === value) return p.start;
      if (p.missing) throw bad('start_project_missing');
      if (isAbs(value) || value.startsWith(sep) || value.split(sep).includes('..')) throw bad('start_outside_project');
      // Erfundene Projekte haben nur ein paar Dateien
      if (!p.files.includes(value)) throw bad('start_file_missing', { file: value });
      return { type, value };
    }

    function putProject(b) {
      const p = find(b.id);
      // Erst alles prüfen, dann übernehmen; gleiche Reihenfolge wie im Backend
      const next = {};
      const read = (key, check) => { if (key in b) next[key] = check(b[key]); };
      for (const key of ['status', 'priority', 'deadline', 'notes', 'description']) read(key, FIELDS[key]);
      read('category', (v) => {
        if (v !== null && typeof v !== 'string') throw bad('category_not_text');
        return v && v.trim() ? knownCat(v) : null;
      });
      for (const key of ['links', 'todos', 'pinned']) read(key, FIELDS[key]);
      read('start', (v) => readStart(v, p));
      Object.assign(p, next);
      if ('start' in next) p.startExists = Boolean(p.start && (p.start.type === 'url' || p.files.includes(p.start.value)));
      p.lastModified = p.lastModified || now2();
      return view(p);
    }

    function putCategories(b) {
      if (!Array.isArray(b.categories)) throw bad('categories_not_list');
      const map = new Map(settings.categories.map((c) => [c.name, null]));
      const list = [];
      for (const c of b.categories) {
        if (!isObject(c)) throw bad('category_needs_fields');
        if (typeof c.name !== 'string') throw bad('category_name_not_text');
        const name = oneLine(c.name);
        const color = String(c.color).toLowerCase();
        if (!name || name.length > 40) throw bad('category_name_length', { max: 40 });
        if (/^(alle|ohne kategorie|all|no category)$/i.test(name)) throw bad('category_reserved', { name });
        if (list.some((x) => x.name.toLowerCase() === name.toLowerCase())) throw new DemoError(409, 'category_exists', { name });
        if (!PALETTE.includes(color)) throw bad('category_color_invalid');
        list.push({ name, color });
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
          const name = checkName(b.name);
          if (!settings.scanRoots.length) throw bad('no_scan_root');
          const base = b.root ? settings.scanRoots.find((r) => same(r, b.root)) : settings.scanRoots[0];
          if (!base) throw bad('scan_root_unknown');
          if (projects.some((p) => same(p.path, join(base, name)))) throw new DemoError(409, 'folder_exists', { name, root: base });
          // Angaben eines früheren Ordners mit diesem Namen: nicht still übernehmen
          const old = orphans.find((o) => same(o.path, join(base, name)));
          if (old && !['keep', 'discard'].includes(b.oldData)) throw new DemoError(409, 'old_data', { name });
          orphans = orphans.filter((o) => o !== old);
          const p = project(name, base, 'scan', { lastModified: now2() });
          if (old && b.oldData === 'keep') for (const key of ['description', 'notes', 'todos', 'links']) p[key] = old[key];
          projects.push(p);
          return view(p);
        }
        case 'POST /api/project/hide': {
          const p = find(b.id);
          if (typeof b.hidden !== 'boolean') throw bad('hidden_not_bool');
          p.hidden = b.hidden;
          settings.hiddenPaths = settings.hiddenPaths.filter((x) => !same(x, p.id));
          if (p.hidden) settings.hiddenPaths.push(p.id);
          return view(p);
        }
        case 'POST /api/project/delete': {
          const p = find(b.id);
          if (p.source !== 'scan') throw new DemoError(403, 'delete_manual');
          if (settings.scanRoots.some((r) => same(r, p.path) || same(r.slice(0, p.path.length + 1), p.path + sep))) throw new DemoError(403, 'delete_protected');
          projects.splice(projects.indexOf(p), 1);
          return { ok: true, id: p.id };
        }
        case 'POST /api/manual': {
          const full = newFolder(b.path);
          const have = projects.find((p) => same(p.path, full));
          if (have) throw new DemoError(409, 'already_in_dashboard', { via: have.source, hidden: have.hidden });
          const category = typeof b.category === 'string' && b.category.trim() ? knownCat(b.category) : null;
          const description = FIELDS.description(b.description ?? null);
          const p = project(leaf(full), full.slice(0, full.length - leaf(full).length - 1), 'manual', {
            category, description, lastModified: now2(),
          });
          projects.push(p);
          settings.manualPaths.push(p.path);
          return view(p);
        }
        case 'POST /api/manual/remove': {
          const p = find(b.id);
          if (p.source !== 'manual') throw bad('remove_not_manual');
          projects.splice(projects.indexOf(p), 1);
          settings.manualPaths = settings.manualPaths.filter((x) => !same(x, p.id));
          return { ok: true, id: p.id };
        }
        case 'POST /api/manual/relocate': {
          const p = find(b.id);
          if (p.source !== 'manual') throw bad('relocate_not_manual');
          const full = newFolder(b.path);
          if (same(full, p.path)) throw bad('relocate_same');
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
          if (!Array.isArray(b.scanRoots)) throw bad('scanroots_not_list');
          const next = [];
          for (const r of b.scanRoots) {
            if (typeof r !== 'string') throw bad('scanroot_not_path');
            // Schon eingerichtete behalten ihre Schreibweise
            const path = settings.scanRoots.find((x) => same(x, r.trim().replace(/[\\/]+$/, ''))) || newFolder(r);
            if (next.some((x) => same(x, path))) throw new DemoError(409, 'scanroot_duplicate', { path });
            next.push(path);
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
              deadline: p.deadline, notes: p.notes, links: p.links, todos: p.todos, pinned: p.pinned, start: p.start, updatedAt: now2() }])) },
        };
        case 'POST /api/open': {
          const p = find(b.id);
          const target = String(b.target ?? '').toLowerCase();
          if (p.missing && target !== 'link') throw new DemoError(404, 'open_folder_missing', { path: p.path });
          if (!['folder', 'vscode', 'link', 'start'].includes(target)) throw bad('open_target_unknown');
          if (target === 'link' && !p.links.some((l) => l.url === b.url)) throw bad('link_unknown');
          if (target === 'start' && !p.start) throw bad('start_none');
          throw bad('demo_unavailable');         // im Browser lässt sich nichts öffnen
        }
        case 'POST /api/open-data':
        case 'POST /api/pick-folder':
        case 'POST /api/import':
          throw bad('demo_unavailable');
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
