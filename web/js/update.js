// Updates (nur in der App)

import { TAURI } from './api.js';
import { calendar } from './calendar.js';
import { confirmAction } from './confirm.js';
import { $ } from './dom.js';
import { startHotkey } from './hotkey.js';
import { t } from './i18n.js';
import { saveAll, unsavedNames } from './save.js';
import { state } from './state.js';
import { toast } from './toasts.js';

let version = '';
let waiting = null;      // Timer: Die Frage wartet auf einen ruhigen Moment

// Prüft kurz nach dem Start und dann täglich auf ein neues Release und fragt vor dem Installieren.
// Fehler (offline, kein Release) bleiben still.
export async function checkForUpdate() {
  let info;
  try { info = await TAURI.invoke('update_check'); } catch { return; }
  if (!info || info.version === state.offered) return;
  state.offered = info.version;
  offerUpdate(info);
}
// Nicht mitten in einer Eingabe oder über einem offenen Dialog fragen
function offerUpdate(info) {
  clearTimeout(waiting);
  if (document.querySelector('dialog[open]') || calendar || Date.now() - state.lastInput < 15000) {
    waiting = setTimeout(() => offerUpdate(info), 5000);
    return;
  }
  askUpdate(info);
}
function askUpdate(info) {
  confirmAction({
    title: t('update.title'),
    text: t('update.text', { version: info.version }),
    ok: t('update.ok'),
    action: async () => {
      // Danach startet das Programm neu
      await saveAll();
      const names = unsavedNames();
      if (names.length) throw new Error(t('update.unsaved', { names: names.join(', ') }));
      toast(t('update.installing'), 'info', 10000);
      try {
        await TAURI.invoke('update_install');
      } catch (err) {
        // Unter Windows ist das Symbol neben der Uhr jetzt weg (main.rs, before_installer)
        startHotkey();
        throw new Error(t('update.failed', { error: (err && err.message) || String(err) }), { cause: err });
      }
    },
  });
}

// Knopf in den Einstellungen: antwortet immer, auch wenn es nichts Neues gibt
async function searchUpdate() {
  const status = $('updateStatus');
  $('updateSearch').disabled = true;
  status.className = 'hint';
  status.textContent = t('update.searching');
  try {
    const info = await TAURI.invoke('update_check');
    status.textContent = info ? t('update.found', { version: info.version }) : t('update.none');
    if (info) {
      state.offered = info.version;
      // Inzwischen kann eine andere Rückfrage offen sein, dann danach
      if ($('confirmDialog').open) offerUpdate(info);
      else { clearTimeout(waiting); askUpdate(info); }
    }
  } catch {
    status.className = 'hint err';
    status.textContent = t('update.checkFailed');
  } finally {
    $('updateSearch').disabled = false;
  }
}

export function renderUpdate() {
  $('updateVersion').textContent = version ? t('update.current', { version }) : '';
}
export function bindUpdate() {
  if (!TAURI) return;
  $('updateSearch').addEventListener('click', searchUpdate);
  const { app } = window.__TAURI__;
  if (app) app.getVersion().then((v) => { version = v; renderUpdate(); }).catch(() => {});
}
