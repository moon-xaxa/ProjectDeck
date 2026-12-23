// Projekte laden, umbenannte Ordner und Ungespeichertes übernehmen

import { api } from './api.js';
import { render } from './cards.js';
import { categories } from './categories.js';
import { CAT_ALL, CAT_NONE, CAT_TODAY } from './constants.js';
import { $ } from './dom.js';
import { hasText, t } from './i18n.js';
import { renderCatSel, showPanelPath, updatePanelMeta } from './panel.js';
import { scheduleRetry } from './save.js';
import { renderSettings } from './settings.js';
import { cloneMeta, findProject, leafName, saveView, state } from './state.js';
import { toast } from './toasts.js';
import { renderPanelTodos } from './todos.js';
import { openWelcome } from './welcome.js';

// quick: "Zuletzt geändert" nur aus dem Cache des Servers nehmen, damit die Karten sofort erscheinen.
// Fehlende Werte holt loadModified() danach nach.
// Laufen mehrere gleichzeitig, zählt nur das neueste; die anderen warten darauf.
export function load(manual = false, quick = false) {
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
