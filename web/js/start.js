// Startziel im Detail-Panel

import { api, enqueue, isTransient } from './api.js';
import { render } from './cards.js';
import { START_KEYS } from './constants.js';
import { $, option } from './dom.js';
import { t } from './i18n.js';
import { buildSegments } from './panel.js';
import { flushSave, saveFailed, saveWorked } from './save.js';
import { findProject, state } from './state.js';
import { openTarget } from './system.js';

export function renderStart(p) {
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
export function setStartMsg(text, cls = '') {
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
export async function loadCandidates(p) {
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

// Felder des Startziels
export function bindStart() {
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
}
