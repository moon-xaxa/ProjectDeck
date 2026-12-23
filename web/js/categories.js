// Kategorien: Farben, Speichern, Dialog für eine neue

import { api, enqueue } from './api.js';
import { render } from './cards.js';
import { CAT_ALL, CAT_NONE, CAT_TODAY } from './constants.js';
import { $, el } from './dom.js';
import { t } from './i18n.js';
import { renderCatSel } from './panel.js';
import { renderSettings } from './settings.js';
import { saveView, state } from './state.js';
import { toast } from './toasts.js';

export function categories() { return state.settings.categories || []; }
function palette() { return state.settings.palette && state.settings.palette.length ? state.settings.palette : ['#e0a84f']; }
export function catColor(name) {
  const c = categories().find((x) => x.name === name);
  return c ? c.color : null;
}
export function catIndex(name) {
  if (!name) return 1e6;
  const i = categories().findIndex((x) => x.name === name);
  return i < 0 ? 1e5 : i;
}
export function nextFreeColor() {
  const used = new Set(categories().map((c) => c.color));
  return palette().find((c) => !used.has(c)) || palette()[categories().length % palette().length];
}
export function buildSwatches(container, selected, onPick, small = false) {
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
export function saveCategories(change, renames = []) {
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

// ------------------------------------------------------------ Neue Kategorie (Dialog)
export function openCatDialog(done) {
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

// Dialog „Neue Kategorie“
export function bindCategoryDialog() {
  $('catDialog').addEventListener('close', () => { state.catDialogDone = null; if (state.current) renderCatSel(); });

  $('catForm').addEventListener('submit', submitCatDialog);
}
