// Fenster schließen (nur in der App)

import { api, DEMO, TAURI } from './api.js';
import { confirmAction } from './confirm.js';
import { CLOSE_WAIT } from './constants.js';
import { $ } from './dom.js';
import { startHotkey } from './hotkey.js';
import { t } from './i18n.js';
import { openQuick } from './quick.js';
import { commitPendingEdit, saveAll, unsavedNames } from './save.js';
import { cloneMeta, state } from './state.js';

async function closeWindow() {
  // Ab jetzt entscheidet die Oberfläche; ohne diese Antwort schließt Rust nach kurzer Zeit selbst
  TAURI.invoke('close_ack').catch(() => {});
  if (state.closing) return;
  state.closing = true;
  let done = false;
  try {
    await Promise.race([
      saveAll().then(() => { done = true; }),
      new Promise((resolve) => { setTimeout(resolve, CLOSE_WAIT); }),
    ]);
  } catch { /* dann ist done false */ }
  state.closing = false;
  const close = () => TAURI.invoke('close_ready');
  const names = unsavedNames();
  // Läuft gerade eine bestätigte Aktion (z. B. ein Update), ist kein Platz für eine Frage
  if ((done && !names.length) || state.confirmBusy) { close().catch(() => {}); return; }
  if ($('confirmDialog').open) $('confirmDialog').close();
  TAURI.invoke('show_window').catch(() => {});     // beim Beenden aus dem Symbol-Menü kann es versteckt sein
  confirmAction({
    title: t('close.title'),
    text: names.length ? t('close.text', { names: names.join(', ') }) : t('close.textBusy'),
    ok: t('close.ok'),
    cancel: t('close.stay'),
    danger: true,
    action: close,
  });
}

// Schließen des Fensters: vorher speichern
export function bindWindow() {
  // In der App: Beim Schließen hält Rust das Fenster offen, bis hier gespeichert ist (main.rs, CloseGuard).
  // Erst wenn das Zuhören steht, meldet sich die Oberfläche an (close_guard); sonst schließt das Fenster sofort.
  if (TAURI && window.__TAURI__.event) {
    window.__TAURI__.event.listen('projectdeck://close-requested', closeWindow).then(() => TAURI.invoke('close_guard')).catch(() => {});
    window.__TAURI__.event.listen('projectdeck://quick-open', (e) => openQuick(Boolean(e.payload && e.payload.hidden)))
      .then(startHotkey).catch(() => {});
  }

  // Speichern nicht verlieren, wenn das Fenster geschlossen wird (Browser; in der App siehe oben)
  window.addEventListener('pagehide', () => {
    commitPendingEdit();
    if (state.saveTimer !== null && state.current && state.draft) {
      clearTimeout(state.saveTimer);
      state.saveTimer = null;
      state.unsaved.set(state.current, { ...state.unsaved.get(state.current), ...cloneMeta(state.draft) });
    }
    for (const [id, fields] of state.unsaved) {
      if (TAURI || DEMO) { api('PUT', '/api/project', { id, ...fields }).catch(() => {}); continue; }
      fetch('/api/project', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, ...fields }),
        keepalive: true,
      }).catch(() => {});
    }
  });
  // Klappt das Speichern gerade nicht, fragt der Browser vor dem Schließen nach
  window.addEventListener('beforeunload', (e) => { if (!TAURI && state.saveTrouble && state.unsaved.size) e.preventDefault(); });
}
