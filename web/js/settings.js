// Einstellungen: Scan-Ordner, manuelle Projekte, Kategorien

import { api, enqueue } from './api.js';
import { buildSwatches, categories, nextFreeColor, saveCategories } from './categories.js';
import { confirmAction } from './confirm.js';
import { $, el } from './dom.js';
import { renderHotkey } from './hotkey.js';
import { t } from './i18n.js';
import { load } from './load.js';
import { loadOrphans } from './orphans.js';
import { closePanel } from './panel.js';
import { postponed } from './pointer.js';
import { confirmRemove } from './projects.js';
import { findProject, state } from './state.js';
import { stripQuotes } from './system.js';
import { toast } from './toasts.js';
import { renderUpdate } from './update.js';

export function saveRoots(change) {
  return enqueue(async () => {
    const res = await api('PUT', '/api/settings/scanroots', { scanRoots: change(state.settings.scanRoots || []) });
    state.settings = res.settings;
  });
}
export function openSettings() {
  if (state.current) closePanel();
  $('rootInput').value = '';
  $('rootError').textContent = '';
  $('catNewName').value = '';
  $('catEditError').textContent = '';
  $('dataError').textContent = '';
  $('updateStatus').textContent = '';
  state.newCatColor = nextFreeColor();
  $('orphanError').textContent = '';
  renderSettings();
  loadOrphans();
  $('settingsDialog').showModal();
}
export function renderSettings() {
  renderHotkey();
  renderUpdate();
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

// Formulare der Einstellungen
export function bindSettings() {
  $('settingsDialog').addEventListener('close', () => load());

  $('rootForm').addEventListener('submit', addRoot);
  $('catNewForm').addEventListener('submit', addCategoryFromSettings);
}
