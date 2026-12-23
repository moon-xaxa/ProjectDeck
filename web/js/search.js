// Suchen, Hervorheben, Filtern und Sortieren

import { catIndex } from './categories.js';
import { CAT_ALL, CAT_NONE, PRIO_RANK } from './constants.js';
import { el } from './dom.js';
import { collator } from './i18n.js';
import { state } from './state.js';

// Groß/klein und Umlaute egal: "kuche" findet "Küchenplaner"
export function fold(s) {
  return String(s || '').toLocaleLowerCase('de').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss');
}
export function searchTerms() {
  return fold(state.view.search).split(/\s+/).filter(Boolean);
}
// Gefalteter Text plus Zuordnung jeder Position zum Originaltext
function foldMap(text) {
  let folded = '';
  const starts = [];
  const ends = [];
  let i = 0;
  for (const ch of text) {
    const f = fold(ch);
    for (let k = 0; k < f.length; k++) { starts.push(i); ends.push(i + ch.length); }
    folded += f;
    i += ch.length;
  }
  return { folded, starts, ends };
}
// Liefert einen Knoten mit <mark> um alle Treffer (DOM-Knoten, kein innerHTML)
export function highlight(text, terms) {
  text = String(text || '');
  if (!terms.length || !text) return document.createTextNode(text);
  const { folded, starts, ends } = foldMap(text);
  const ranges = [];
  for (const term of terms) {
    let idx = folded.indexOf(term);
    while (idx !== -1) {
      ranges.push([starts[idx], ends[idx + term.length - 1]]);
      idx = folded.indexOf(term, idx + term.length);
    }
  }
  if (!ranges.length) return document.createTextNode(text);
  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  const frag = document.createDocumentFragment();
  let pos = 0;
  for (const [a, b] of merged) {
    if (a > pos) frag.appendChild(document.createTextNode(text.slice(pos, a)));
    frag.appendChild(el('mark', null, text.slice(a, b)));
    pos = b;
  }
  if (pos < text.length) frag.appendChild(document.createTextNode(text.slice(pos)));
  return frag;
}
// Alle Wörter müssen vorkommen (in beliebigen Feldern). Treffer im Namen zählen am meisten.
export function matchScore(p, terms) {
  if (!terms.length) return 0;
  const name = fold(p.name);
  const desc = fold(p.description);
  const rest = fold([p.category || '', p.notes, p.path, ...(p.links || []).flatMap((l) => [l.title, l.url]),
    ...(p.todos || []).map((x) => x.text)].join('\n'));
  let score = 0;
  for (const term of terms) {
    if (name.includes(term)) score += 100;
    else if (desc.includes(term)) score += 10;
    else if (rest.includes(term)) score += 1;
    else return -1;
  }
  return score;
}

// ------------------------------------------------------------ Filtern & Sortieren
export function baseFiltered(terms) {
  // Status, Ausgeblendete und Suche – aber noch ohne Kategorie-Filter (für die Zähler)
  const f = state.view.status;
  const out = [];
  for (const p of state.projects) {
    if (p.hidden && !state.view.showHidden) continue;
    if (f !== 'alle' && p.status !== f) continue;
    const score = matchScore(p, terms);
    if (score < 0) continue;
    out.push({ p, score });
  }
  return out;
}
export function inCategory(p, cat) {
  if (cat === CAT_ALL) return true;
  if (cat === CAT_NONE) return !p.category;
  return p.category === cat;
}
export function sortList(items, terms) {
  const byName = (a, b) => collator.compare(a.name, b.name);
  const byDeadline = (a, b) => {
    if (!a.deadline && !b.deadline) return 0;
    if (!a.deadline) return 1;
    if (!b.deadline) return -1;
    return a.deadline < b.deadline ? -1 : a.deadline > b.deadline ? 1 : 0;
  };
  const byPrio = (a, b) => PRIO_RANK[a.priority] - PRIO_RANK[b.priority];
  const byModified = (a, b) => (Date.parse(b.lastModified) || 0) - (Date.parse(a.lastModified) || 0);
  const byCat = (a, b) => catIndex(a.category) - catIndex(b.category);
  // Erledigte Projekte stehen bei Deadline/Priorität hinten
  const byDone = (a, b) => (a.status === 'fertig') - (b.status === 'fertig');
  const byPin = (a, b) => Boolean(b.pinned) - Boolean(a.pinned);

  const cmp = {
    deadline: (a, b) => byDone(a, b) || byDeadline(a, b) || byPrio(a, b) || byName(a, b),
    priority: (a, b) => byDone(a, b) || byPrio(a, b) || byDeadline(a, b) || byName(a, b),
    modified: (a, b) => byModified(a, b) || byName(a, b),
    name: byName,
    category: (a, b) => byCat(a, b) || byName(a, b),
  }[state.view.sort];

  return items.sort((x, y) => (terms.length ? y.score - x.score : 0) || byPin(x.p, y.p) || cmp(x.p, y.p)).map((x) => x.p);
}
