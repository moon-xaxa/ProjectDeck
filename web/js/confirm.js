// Rückfrage-Dialog

import { closeCalendar } from './calendar.js';
import { $, el } from './dom.js';
import { t } from './i18n.js';
import { state } from './state.js';

// text: String oder Liste aus Strings und [String, 'strong']
export function confirmAction({ title, text, ok = t('common.ok'), cancel = t('common.cancel'), danger = false, action }) {
  closeCalendar();
  $('confirmTitle').textContent = title;
  const box = $('confirmText');
  box.replaceChildren(...(Array.isArray(text) ? text : [text]).map((part) => (
    Array.isArray(part) ? el('strong', null, part[0]) : document.createTextNode(part))));
  $('confirmError').textContent = '';
  const okBtn = $('confirmOk');
  okBtn.textContent = ok;
  okBtn.className = danger ? 'btn btn-danger-solid' : 'btn btn-accent';
  okBtn.disabled = false;
  $('confirmCancel').textContent = cancel;
  $('confirmDialog').classList.toggle('dialog-danger', danger);
  state.confirmAction = action;
  $('confirmDialog').showModal();
  $('confirmCancel').focus();        // sichere Wahl vorausgewählt
}
async function runConfirm(e) {
  e.preventDefault();
  const action = state.confirmAction;
  if (!action) { $('confirmDialog').close(); return; }
  const okBtn = $('confirmOk');
  const label = okBtn.textContent;
  // Was läuft, lässt sich nicht mehr abbrechen: Dialog so lange offen halten
  const lock = (on) => { state.confirmBusy = on; okBtn.disabled = on; $('confirmCancel').disabled = on; };
  lock(true);
  okBtn.textContent = t('common.wait');
  $('confirmError').textContent = '';
  try {
    await action();
    lock(false);
    state.confirmAction = null;
    $('confirmDialog').close();
  } catch (err) {
    lock(false);
    $('confirmError').textContent = (err && err.message) || String(err);
    okBtn.textContent = label;
  }
}

// Alle Dialoge schließen, dazu die Rückfrage
export function bindDialogs() {
  // Dialoge: Schließen-Buttons und Klick auf den abgedunkelten Hintergrund
  for (const d of document.querySelectorAll('dialog')) {
    // Nur schließen, wenn der Klick auch auf dem Hintergrund begann (nicht beim Markieren von Text im Feld)
    let downOnBackdrop = false;
    d.addEventListener('mousedown', (e) => { downOnBackdrop = e.target === d; });
    d.addEventListener('click', (e) => {
      if (d === $('confirmDialog') && state.confirmBusy) return;
      if (e.target === d && downOnBackdrop) d.close();
      const c = e.target.closest('[data-close]');
      if (c && d.contains(c)) d.close();
    });
  }

  $('confirmForm').addEventListener('submit', runConfirm);
  $('confirmCancel').addEventListener('click', () => $('confirmDialog').close());
  // close kommt verzögert: Ist der Dialog schon wieder offen, gehört die Aktion zur neuen Frage
  $('confirmDialog').addEventListener('close', () => { if (!$('confirmDialog').open) state.confirmAction = null; });
  const stayOpen = (e) => { if (state.confirmBusy) e.preventDefault(); };
  $('confirmDialog').addEventListener('cancel', stayOpen);
  $('confirmDialog').addEventListener('keydown', (e) => { if (e.key === 'Escape') stayOpen(e); });
}
