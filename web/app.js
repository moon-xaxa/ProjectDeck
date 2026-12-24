// ProjectDeck: Einstieg der Oberfläche (Module in js/, ohne Abhängigkeiten und ohne Build-Schritt)

import { DEMO, TAURI } from './js/api.js';
import { bindBackup } from './js/backup.js';
import { bindCards, render } from './js/cards.js';
import { bindCategoryDialog } from './js/categories.js';
import { bindDialogs } from './js/confirm.js';
import { DAY, LANG_KEY } from './js/constants.js';
import { $ } from './js/dom.js';
import { startHeartbeat } from './js/heartbeat.js';
import { bindHotkey, hotkeyPref, setHotkey } from './js/hotkey.js';
import { applyStaticTexts, langPref, setupLang } from './js/i18n.js';
import { bindKeyboard } from './js/keyboard.js';
import { load } from './js/load.js';
import { renderOrphans } from './js/orphans.js';
import {
  bindPanel, renderCatSel, renderDeadlineHint, renderLinks, renderNotesCount, renderSegments, updatePanelMeta,
} from './js/panel.js';
import { watchPointer } from './js/pointer.js';
import { bindProjects, openAddDialog, openNewDialog } from './js/projects.js';
import { bindQuick } from './js/quick.js';
import { bindSettings, openSettings, renderSettings } from './js/settings.js';
import { bindStart } from './js/start.js';
import { state } from './js/state.js';
import { bindSystem } from './js/system.js';
import { bindUpdate, checkForUpdate } from './js/update.js';
import { bindWelcome, renderWelcome } from './js/welcome.js';
import { bindWindow } from './js/window.js';

function bind() {
  watchPointer();
  bindCards();
  bindQuick();
  bindHotkey();
  bindBackup();
  bindSystem();
  bindWelcome();
  bindDialogs();
  bindProjects();
  bindCategoryDialog();
  bindSettings();
  bindPanel();
  bindStart();
  bindKeyboard();
  bindUpdate();
  bindWindow();

  // Höhe der Kopfzeile für die klebende Seitenleiste
  const topbar = document.querySelector('.topbar');
  const setTop = () => document.documentElement.style.setProperty('--topbar-h', `${topbar.offsetHeight}px`);
  new ResizeObserver(setTop).observe(topbar);
  setTop();

  $('manageCats').addEventListener('click', openSettings);

  // Sprache: sofort umschalten, Wahl im Browser-Speicher merken
  const langSel = $('langSelect');
  langSel.value = langPref();
  langSel.addEventListener('change', () => {
    try { localStorage.setItem(LANG_KEY, langSel.value); } catch { /* egal */ }
    setupLang();
    applyStaticTexts();
    render();
    renderSettings();
    renderOrphans();
    if (TAURI && hotkeyPref()) setHotkey(hotkeyPref()).catch(() => {});     // Texte im Symbol-Menü
    if (state.current) { updatePanelMeta(); renderCatSel(); renderSegments(); renderDeadlineHint(); renderNotesCount(); renderLinks(); }
    if ($('welcomeDialog').open) renderWelcome();
  });

  $('refresh').addEventListener('click', () => load(true));
  $('newProject').addEventListener('click', openNewDialog);
  $('addProject').addEventListener('click', openAddDialog);
  $('openSettings').addEventListener('click', openSettings);

  // Beim Zurückkehren ins Fenster neu scannen (höchstens alle 10 s)
  window.addEventListener('focus', () => {
    if (Date.now() - state.lastLoad > 10000 && !document.querySelector('dialog[open]')) load();
  });

  // Relative Zeitangaben aktuell halten
  setInterval(() => { render(); if (state.current) updatePanelMeta(); }, 60000);
}

applyStaticTexts();
$('demoBadge').hidden = !DEMO;
bind();
render();
load(false, true);
startHeartbeat();
if (TAURI) {
  setTimeout(checkForUpdate, 5000);
  setInterval(checkForUpdate, DAY);      // läuft das Programm im Hintergrund weiter, sonst nie
}
