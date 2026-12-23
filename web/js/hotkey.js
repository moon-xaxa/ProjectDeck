// Tastenkürzel von überall (nur in der App)

import { TAURI } from './api.js';
import { HOTKEY_KEY, HOTKEYS, PLATFORM } from './constants.js';
import { $, option } from './dom.js';
import { t } from './i18n.js';
import { toast } from './toasts.js';

export function hotkeyPref() {
  try {
    const v = localStorage.getItem(HOTKEY_KEY);
    return HOTKEYS.includes(v) ? v : '';
  } catch {
    return '';
  }
}
function hotkeyLabel(v) {
  const names = PLATFORM === 'mac'
    // Zeichen und Name der Taste: Die Zeichen allein kennt nicht jeder
    ? { Ctrl: 'control ⌃', Alt: 'option ⌥', Shift: 'shift ⇧', Space: t('key.space') }
    : { Ctrl: t('key.ctrl'), Alt: 'Alt', Shift: t('key.shift'), Space: t('key.space') };
  return v.split('+').map((k) => names[k] || k).join(PLATFORM === 'mac' ? ' + ' : '+');
}
// Meldet das Kürzel beim System an ('' = aus). Solange es an ist, läuft das Programm nach dem Schließen weiter.
export function setHotkey(v) {
  return TAURI.invoke('set_hotkey', { shortcut: v || null, open: t('tray.open'), quit: t('tray.quit') });
}
export function renderHotkey() {
  const v = hotkeyPref();
  $('hotkeySelect').replaceChildren(option('', t('hotkey.off')), ...HOTKEYS.map((k) => option(k, hotkeyLabel(k))));
  $('hotkeySelect').value = v;
  $('quitApp').hidden = !v;
}
async function changeHotkey() {
  const v = $('hotkeySelect').value;
  $('hotkeyError').textContent = '';
  try {
    await setHotkey(v);
    try { localStorage.setItem(HOTKEY_KEY, v); } catch { /* gilt dann bis zum Beenden */ }
  } catch {
    $('hotkeyError').textContent = t('hotkey.taken', { k: hotkeyLabel(v) });
  }
  renderHotkey();
}
export function startHotkey() {
  const v = hotkeyPref();
  if (v) setHotkey(v).catch(() => toast(t('hotkey.taken', { k: hotkeyLabel(v) }), 'error', 8000));
}

// Auswahl des Kürzels und „Beenden“ in den Einstellungen
export function bindHotkey() {
  $('hotkeySelect').addEventListener('change', changeHotkey);
  $('quitApp').addEventListener('click', () => TAURI.invoke('quit_app').catch((e) => toast(String(e))));
}
