// Automatisch speichern, nach Fehlern wiederholen (siehe docs/ENTWICKLUNG.md)

import { api, enqueue, isTransient } from './api.js';
import { render, renderSoon } from './cards.js';
import { RETRY_DELAY, RETRY_MAX, SAVE_DELAY } from './constants.js';
import { $ } from './dom.js';
import { t } from './i18n.js';
import { load } from './load.js';
import { closePanel, renderCatSel, renderDeadlineHint } from './panel.js';
import { setStartMsg } from './start.js';
import { cloneMeta, findProject, leafName, state } from './state.js';
import { toast } from './toasts.js';

// To-do-Text, Startziel und Kategorie-Name werden erst beim Verlassen des Feldes übernommen (change). Vor dem
// Schließen des Panels oder Fensters das Feld deshalb verlassen: change läuft dabei sofort und reiht das
// Speichern ein.
export function commitPendingEdit() {
  const a = document.activeElement;
  if (a && a.matches && a.matches('input.todo-text, #startFileInput, #startUrlInput, #catEditList input')) a.blur();
}

// ------------------------------------------------------------ Automatisch speichern
export function setSaveState(text, cls = '') {
  const s = $('saveState');
  s.textContent = text;
  s.className = `save-state ${cls}`;
}
export function changed(typing = false) {
  // Karte sofort aktualisieren (beim Tippen nach einer kurzen Pause), Server etwas später
  const p = findProject(state.current);
  if (p) Object.assign(p, cloneMeta(state.draft));
  renderDeadlineHint();
  if (typing) renderSoon(); else render();
  setSaveState('…');
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(flushSave, SAVE_DELAY);
}
export function flushSave() {
  if (state.saveTimer === null) return state.saveChain;
  clearTimeout(state.saveTimer);
  state.saveTimer = null;
  if (!state.current || !state.draft) return state.saveChain;
  return queueSave(state.current, cloneMeta(state.draft));
}
export function queueSave(id, fields) {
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
export function saveWorked() {
  if (state.saveTrouble && !state.unsaved.size) {
    state.saveTrouble = false;
    toast(t('save.recovered'), 'info', 4000);
  }
  state.retryDelay = RETRY_DELAY;
}
// Die Änderungen bleiben in state.unsaved, bis sie gespeichert sind; nur Abgelehntes lohnt keinen neuen Versuch
export function saveFailed(id, e) {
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
export function scheduleRetry() {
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
export async function saveAll() {
  commitPendingEdit();
  retryUnsaved();
  let chain;
  do {
    flushSave();
    chain = state.saveChain;
    await chain;
    // Wurde währenddessen weitergetippt, läuft wieder der Timer aus changed(): noch eine Runde
  } while (chain !== state.saveChain || state.saveTimer !== null);
}
// Namen der Projekte, bei denen etwas nicht gespeichert ist
export function unsavedNames() {
  return [...new Set([...state.unsaved.keys(), ...state.rejected])].map((id) => (findProject(id) || { name: leafName(id) }).name);
}
// Projekt ist weg (gelöscht oder entfernt): nichts mehr speichern
export function dropProject(id) {
  if (state.current === id) closePanel();
  for (const x of [state.unsaved, state.rejected, state.lost]) x.delete(id);
  state.projects = state.projects.filter((x) => x.id !== id);
}
