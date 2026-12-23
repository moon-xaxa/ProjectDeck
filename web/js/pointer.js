// Neuzeichnen verschieben, solange die Maustaste gedrückt ist

// Drücken verlässt ein Feld und speichert es. Würde die Liste vor dem Loslassen neu aufgebaut, ginge der Klick
// verloren: Der gedrückte Knopf wäre weg. Deshalb wartet das Neuzeichnen bis nach dem Klick.
let pointerDown = false;
const waiting = new Set();
// true: jetzt nicht zeichnen, wird nachgeholt
export function postponed(fn) {
  if (!pointerDown) { waiting.delete(fn); return false; }
  waiting.add(fn);
  return true;
}
function pointerReleased() {
  if (!pointerDown) return;
  pointerDown = false;
  // Der Klick kommt gleich nach dem Loslassen, also noch vor dem Nachholen
  setTimeout(() => { for (const fn of [...waiting]) fn(); }, 0);
}
export function watchPointer() {
  document.addEventListener('pointerdown', (e) => {
    // Auswahllisten öffnen ein eigenes Fenster; das Loslassen kommt dort hier nicht an
    if (e.button === 0 && !e.target.closest('select')) pointerDown = true;
  }, true);
  for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, pointerReleased, true);
  // Außerhalb losgelassen
  document.addEventListener('pointermove', (e) => { if (!(e.buttons & 1)) pointerReleased(); }, true);
  window.addEventListener('blur', pointerReleased);
}
