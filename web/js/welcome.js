// Ersteinrichtung

import { $ } from './dom.js';
import { t } from './i18n.js';
import { load } from './load.js';
import { saveRoots } from './settings.js';
import { state } from './state.js';
import { stripQuotes } from './system.js';
import { toast } from './toasts.js';

// Erscheint, solange noch nichts gespeichert ist (Server meldet firstRun).
function welcomeSuggestion() {
  const def = state.settings.defaultScanRoot;
  const roots = state.settings.scanRoots || [];
  const found = state.projects.filter((p) => p.source === 'scan').length;
  return { def, found, show: Boolean(def) && roots.length === 1 && roots[0] === def && found > 0 };
}
export function renderWelcome() {
  const { def, found, show } = welcomeSuggestion();
  $('welcomeSuggest').hidden = !show;
  $('welcomeSuggestPath').textContent = def || '';
  $('welcomeSuggestCount').textContent = t('welcome.found', { n: found });
  const lbl = $('welcomeOtherLabel');
  lbl.dataset.i18n = show ? 'welcome.other' : 'welcome.otherOnly';
  lbl.textContent = t(lbl.dataset.i18n);
  $('welcomeBroken').hidden = !state.brokenFile;
  $('welcomeBrokenText').textContent = t('welcome.broken', { file: state.brokenFile });
}
export function openWelcome() {
  state.welcomeShown = true;
  $('welcomeInput').value = '';
  $('welcomeError').textContent = '';
  renderWelcome();
  $('welcomeDialog').showModal();
  ($('welcomeSuggest').hidden ? $('welcomeInput') : $('welcomeUseSuggest')).focus();
}
async function finishWelcome(scanRoots, btn) {
  $('welcomeError').textContent = '';
  btn.disabled = true;
  try {
    await saveRoots(() => scanRoots);
    $('welcomeDialog').close();
    await load();
    if (scanRoots.length) toast(t('welcome.done'), 'info', 3500);
  } catch (e) {
    $('welcomeError').textContent = e.message;
  } finally {
    btn.disabled = false;
  }
}

// Knöpfe der Ersteinrichtung
export function bindWelcome() {
  $('welcomeUseSuggest').addEventListener('click', (e) => finishWelcome([welcomeSuggestion().def], e.currentTarget));
  $('welcomeSkip').addEventListener('click', (e) => finishWelcome([], e.currentTarget));
  $('welcomeImport').addEventListener('click', () => { state.importErr = 'welcomeError'; $('importFile').click(); });
  $('welcomeForm').addEventListener('submit', (e) => {
    e.preventDefault();
    stripQuotes($('welcomeInput'));
    const path = $('welcomeInput').value.trim();
    if (!path) { $('welcomeError').textContent = t('path.need'); $('welcomeInput').focus(); return; }
    finishWelcome([path], $('welcomeUseOther'));
  });
}
