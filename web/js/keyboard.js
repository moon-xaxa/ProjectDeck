// Tasten, die überall gelten: Schnellöffner, Rückgängig, Esc, Tab im Panel, Suche

import { $ } from './dom.js';
import { closePanel } from './panel.js';
import { openQuick } from './quick.js';
import { state } from './state.js';

export function bindKeyboard() {
  document.addEventListener('keydown', () => { state.lastInput = Date.now(); }, true);
  document.addEventListener('keydown', (e) => {
    // Strg+P: Schnellöffner (sonst käme der Druckdialog der WebView)
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'p') {
      e.preventDefault();
      openQuick();
      return;
    }
    // Offene Dialoge regeln Esc und Tab selbst
    if (document.querySelector('dialog[open]')) return;
    // Strg+Z holt zuletzt Gelöschtes zurück; in Textfeldern bleibt es beim normalen Rückgängig. Ausnahme: leere
    // Felder, in die der Fokus nach dem Löschen von selbst springt.
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z' && state.undo.length) {
      const a = document.activeElement;
      const isText = a.matches('textarea, select, input:not([type="checkbox"])');
      if (!isText || (!a.value && a.matches('[data-act="todo-new"], #linkTitle'))) {
        e.preventDefault();
        state.undo[state.undo.length - 1].run();
        return;
      }
    }
    if (e.key === 'Escape' && state.current) {
      e.preventDefault();
      closePanel();
      return;
    }
    // Fokus im Panel halten (Dialog)
    if (e.key === 'Tab' && state.current) {
      const focusables = [...$('panel').querySelectorAll('button, input, textarea, select, a[href], [tabindex="0"]')]
        .filter((n) => !n.disabled && n.tabIndex >= 0 && n.offsetParent !== null);
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      return;
    }
    // "/" oder Strg+K springt ins Suchfeld
    const inField = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
    const ctrlK = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k';
    if (!state.current && (ctrlK || (e.key === '/' && !inField))) {
      e.preventDefault();
      $('search').focus();
      $('search').select();
    }
  });
}
