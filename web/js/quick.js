// Schnellöffner (Strg+P, in der App auch von überall)

import { closeCalendar } from './calendar.js';
import { catColor } from './categories.js';
import { QUICK_MAX } from './constants.js';
import { $, el } from './dom.js';
import { load } from './load.js';
import { openPanel } from './panel.js';
import { fold, highlight, matchScore } from './search.js';
import { state } from './state.js';
import { hideWindow, openTarget } from './system.js';

// hide: Das Fenster war versteckt, als das Tastenkürzel kam, und verschwindet danach wieder.
export function openQuick(hide = false) {
  const d = $('quickDialog');
  if (d.open) { $('quickInput').select(); return; }
  // Über einer laufenden Rückfrage oder Ersteinrichtung nichts Neues öffnen
  if (document.querySelector('dialog[open]')) return;
  closeCalendar();
  state.quick = { ids: [], at: 0, hide };
  $('quickInput').value = '';
  renderQuick();
  d.showModal();
  $('quickInput').focus();
  if (Date.now() - state.lastLoad > 10000) load(false, true).then(renderQuick);
}
function quickMatches() {
  const terms = fold($('quickInput').value).split(/\s+/).filter(Boolean);
  const found = [];
  for (const p of state.projects) {
    if (p.hidden || p.missing) continue;
    let score = matchScore(p, terms);
    if (score < 0) continue;
    const name = fold(p.name);
    if (terms.length && name.startsWith(terms[0])) score += 50;
    found.push({ p, score });
  }
  const changedAt = (p) => Date.parse(p.lastModified) || 0;
  found.sort((a, b) => b.score - a.score || Boolean(b.p.pinned) - Boolean(a.p.pinned)
    || (a.p.status === 'fertig') - (b.p.status === 'fertig') || changedAt(b.p) - changedAt(a.p));
  return { terms, list: found.slice(0, QUICK_MAX).map((x) => x.p) };
}
function renderQuick() {
  if (!state.quick) return;
  const { terms, list } = quickMatches();
  const before = state.quick.ids[state.quick.at];
  state.quick.ids = list.map((p) => p.id);
  state.quick.at = Math.max(0, state.quick.ids.indexOf(before));
  $('quickList').replaceChildren(...list.map((p, i) => {
    const li = el('li', 'quick-item');
    li.id = `quick-${i}`;
    li.setAttribute('role', 'option');
    const dot = el('span', p.category ? 'dot' : 'dot dot-none');
    if (p.category) dot.style.setProperty('--c', catColor(p.category) || '#a39a8e');
    const name = el('span', 'quick-name');
    name.appendChild(highlight(p.name, terms));
    li.append(dot, name, el('span', 'quick-desc', p.description || ''));
    li.addEventListener('mousedown', (e) => e.preventDefault());    // Fokus bleibt im Eingabefeld
    li.addEventListener('click', (e) => { state.quick.at = i; runQuick(e); });
    return li;
  }));
  $('quickEmpty').hidden = list.length > 0;
  markQuick();
}
function markQuick() {
  const items = [...$('quickList').children];
  items.forEach((li, i) => li.setAttribute('aria-selected', String(i === state.quick.at)));
  const cur = items[state.quick.at];
  if (cur) $('quickInput').setAttribute('aria-activedescendant', cur.id);
  else $('quickInput').removeAttribute('aria-activedescendant');
}
// Enter: VS Code, mit Strg/⌘: Ordner, mit Umschalt: Details
async function runQuick(e) {
  const { ids, at, hide } = state.quick;
  const id = ids[at];
  if (!id) return;
  const details = e.shiftKey;
  const target = e.ctrlKey || e.metaKey ? 'folder' : 'vscode';
  state.quick.hide = false;            // sonst verschwindet das Fenster schon beim Schließen des Dialogs
  $('quickDialog').close();
  if (details) { openPanel(id); return; }
  if (await openTarget(id, target) && hide) hideWindow();
}

// Eingabe, Pfeiltasten und Schließen des Schnellöffners
export function bindQuick() {
  $('quickInput').addEventListener('input', () => { state.quick.at = 0; state.quick.ids = []; renderQuick(); });
  $('quickInput').addEventListener('keydown', (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    const n = state.quick ? state.quick.ids.length : 0;
    if (step && n) {
      e.preventDefault();
      state.quick.at = (state.quick.at + step + n) % n;
      markQuick();
    } else if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      runQuick(e);
    }
  });
  $('quickDialog').addEventListener('close', () => {
    if (state.quick && state.quick.hide) hideWindow();
    state.quick = null;
  });
}
