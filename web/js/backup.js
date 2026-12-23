// Export und Import

import { api, enqueue, TAURI } from './api.js';
import { confirmAction } from './confirm.js';
import { todayYMD } from './dates.js';
import { $, el } from './dom.js';
import { t } from './i18n.js';
import { load } from './load.js';
import { loadOrphans } from './orphans.js';
import { flushSave } from './save.js';
import { renderSettings } from './settings.js';
import { state } from './state.js';
import { toast } from './toasts.js';

async function exportData() {
  $('dataError').textContent = '';
  try {
    // Eben noch geändert (z. B. eine Kategorie umbenannt)? Das gehört mit in die Sicherung
    await state.saveChain;
    const name = `projectdeck-${todayYMD()}.json`;
    // In der App: „Speichern unter“-Dialog (Downloads funktionieren im App-Fenster nicht zuverlässig)
    if (TAURI) {
      const res = await api('POST', '/api/export-file', { name });
      if (res.path) toast(t('export.toastPath', { path: res.path }), 'info', 5000);
      return;
    }
    const data = await api('GET', '/api/export');
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = el('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    toast(t('export.toast', { name }), 'info', 5000);
  } catch (e) {
    $('dataError').textContent = e.message;
  }
}
// Fehler erscheinen dort, wo der Import angestoßen wurde (Einstellungen oder Ersteinrichtung)
async function importFile(file) {
  const errEl = $(state.importErr || 'dataError');
  errEl.textContent = '';
  let parsed;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    errEl.textContent = t('import.notJson', { name: file.name });
    return;
  }
  // Offensichtlich falsche Dateien gleich melden, ohne Rückfrage (der Server prüft trotzdem)
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  if (isObj(parsed) && 'app' in parsed && !['projectdeck', 'projekt-dashboard'].includes(parsed.app)) {
    errEl.textContent = t('err.import_wrong_app');
    return;
  }
  const data = isObj(parsed) && 'app' in parsed ? parsed.data : parsed;
  if (!isObj(data) || !('settings' in data || 'projects' in data)) {
    errEl.textContent = t('err.import_invalid');
    return;
  }
  const projects = data && typeof data === 'object' && data.projects && typeof data.projects === 'object' ? data.projects : {};
  confirmAction({
    title: t('import.title'),
    text: t('import.text', { name: file.name, n: Object.keys(projects).length }),
    ok: t('import.ok'),
    danger: true,
    action: async () => {
      flushSave();
      const res = await enqueue(async () => {
        const r = await api('POST', '/api/import', parsed);
        // Der Import ersetzt alles, auch noch nicht Gespeichertes
        for (const x of [state.unsaved, state.rejected, state.lost]) x.clear();
        return r;
      });
      if ($('welcomeDialog').open) $('welcomeDialog').close();
      await load();
      if ($('settingsDialog').open) { renderSettings(); loadOrphans(); }
      toast(t('import.toast', { n: res.projects }), 'info', 4000);
    },
  });
}

// Knöpfe für Export und Import
export function bindBackup() {
  $('exportBtn').addEventListener('click', exportData);

  $('importBtn').addEventListener('click', () => { state.importErr = 'dataError'; $('importFile').click(); });

  $('importFile').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';           // dieselbe Datei soll erneut wählbar sein
    if (f) importFile(f);
  });
}
