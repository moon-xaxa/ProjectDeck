// Projekte anlegen, hinzufügen, ausblenden, entfernen, löschen

import { api, enqueue } from './api.js';
import { render, revealProject } from './cards.js';
import { categories } from './categories.js';
import { confirmAction } from './confirm.js';
import { PLATFORM } from './constants.js';
import { $, el, option } from './dom.js';
import { t } from './i18n.js';
import { load } from './load.js';
import { closePanel, openPanel, renderDangerZone } from './panel.js';
import { dropProject, flushSave } from './save.js';
import { renderSettings, saveRoots } from './settings.js';
import { findProject, state } from './state.js';
import { stripQuotes } from './system.js';
import { toast } from './toasts.js';

export async function toggleHidden(id) {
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
export function confirmRemove(id) {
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
export function confirmDelete(id) {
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

// ------------------------------------------------------------ Neues Projekt anlegen
function folderNameProblem(name) {
  if (!name) return t('name.empty');
  if (name.length > 100) return t('name.long');
  // eslint-disable-next-line no-control-regex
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
export function openNewDialog() {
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
export function openAddDialog() {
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
export function openRelocate(id) {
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

// Formulare für neue, hinzugefügte und verschobene Projekte
export function bindProjects() {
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
}
