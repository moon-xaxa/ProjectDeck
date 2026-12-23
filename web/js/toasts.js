// Kurze Meldungen und „Rückgängig“

import { UNDO_TIME } from './constants.js';
import { $, el } from './dom.js';
import { t } from './i18n.js';
import { findProject, state } from './state.js';

export function toast(message, kind = 'error', ms = 4500) {
  const box = el('div', kind === 'info' ? 'toast info' : 'toast', message);
  const wrap = $('toasts');
  wrap.appendChild(box);
  raiseToasts(wrap);
  setTimeout(() => {
    box.remove();
    if (!wrap.children.length && wrap.hidePopover && wrap.matches(':popover-open')) wrap.hidePopover();
  }, ms);
  return box;
}
// Meldung mit Knopf „Rückgängig“ (auch Strg+Z, siehe bind). restore macht die Löschung im Projekt id rückgängig.
export function undoToast(id, message, restore) {
  const box = toast('', 'info', UNDO_TIME);
  const btn = el('button', 'btn btn-small', t('common.undo'));
  btn.type = 'button';
  btn.title = t('common.undoTitle');
  const entry = {
    id,
    run() {
      const now = entry.id;      // kann sich ändern, wenn der Ordner umbenannt wird
      const hadFocus = document.activeElement === btn;
      drop();
      box.remove();
      if (findProject(now)) restore(now);
      // Der Knopf ist weg: Fokus zurück zur Karte
      const title = hadFocus && document.querySelector(`#grid [data-id="${CSS.escape(now)}"][data-act="open"]`);
      if (title) title.focus({ preventScroll: true });
    },
  };
  const drop = () => { state.undo = state.undo.filter((x) => x !== entry); };
  btn.addEventListener('mousedown', (e) => e.preventDefault());   // Fokus bleibt, wo er war
  btn.addEventListener('click', () => entry.run());
  box.classList.add('has-action');
  box.append(el('span', 'toast-text', message), btn);
  state.undo.push(entry);
  setTimeout(drop, UNDO_TIME);
}
// Gelöschte Einträge ([Eintrag, frühere Stelle], aufsteigend) wieder einsortieren
export function reinsert(list, removed) {
  const out = [...list];
  for (const [item, i] of removed) out.splice(Math.min(i, out.length), 0, item);
  return out;
}
// Offene Dialoge liegen in der obersten Ebene des Browsers und würden Meldungen verdecken (z-index hilft nicht).
// Als Popover kommen die Meldungen auch dorthin; erneut geöffnet liegen sie über später geöffneten Dialogen.
function raiseToasts(wrap) {
  if (!wrap.showPopover) return;      // ältere WebViews: wie bisher
  if (wrap.matches(':popover-open')) wrap.hidePopover();
  wrap.showPopover();
}
