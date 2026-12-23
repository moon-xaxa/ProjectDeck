// Zustand der Oberfläche und gemerkte Ansicht

import { CAT_ALL, FILTERS, LS_KEY, RETRY_DELAY, SORTS } from './constants.js';

export const state = {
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
export function saveView() {
  const { search, ...view } = state.view;
  try { localStorage.setItem(LS_KEY, JSON.stringify(view)); } catch { /* egal */ }
}
export function leafName(path) {
  return path.split(/[\\/]/).filter(Boolean).pop() || path;
}
export function findProject(id) {
  return state.projects.find((p) => p.id === id) || null;
}
export function cloneMeta(p) {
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
