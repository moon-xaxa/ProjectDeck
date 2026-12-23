// Ordner, Programme und Dialoge des Systems

import { api, TAURI } from './api.js';
import { $ } from './dom.js';
import { t } from './i18n.js';
import { toast } from './toasts.js';

export async function openTarget(id, target) {
  try {
    await api('POST', '/api/open', { id, target });
    if (['vscode', 'folder', 'start'].includes(target)) toast(t(`open.${target}`), 'info', 1800);
    return true;
  } catch (e) {
    toast(e.message);
    return false;
  }
}
export function hideWindow() {
  if (TAURI) TAURI.invoke('hide_window').catch(() => {});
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
export function stripQuotes(input) {
  const v = input.value;
  const clean = v.trim().replace(/^"+|"+$/g, '');
  if (clean !== v) input.value = clean;
}
async function openDataDir() {
  try { await api('POST', '/api/open-data', {}); } catch (e) { toast(e.message); }
}

// Datenordner öffnen, Ordner auswählen, Pfadfelder
export function bindSystem() {
  // Den Datenordner öffnen kann nur die App
  for (const n of document.querySelectorAll('[data-app-only]')) n.hidden = !TAURI;
  for (const id of ['openData', 'welcomeOpenData']) $(id).addEventListener('click', openDataDir);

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
}
