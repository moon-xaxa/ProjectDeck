// Seite „Heute“

import { catColor } from './categories.js';
import { PRIO_RANK, SOON_DAYS } from './constants.js';
import { deadlineInfo, todayYMD } from './dates.js';
import { $, el, icon } from './dom.js';
import { collator, t } from './i18n.js';
import { openPanel } from './panel.js';
import { baseFiltered, fold, highlight } from './search.js';
import { state } from './state.js';
import { undoToast } from './toasts.js';
import { dueField, nextTodoId, todoCounts, todoIndex, updateTodo } from './todos.js';

// Heute oder früher fällig, über alle Projekte (für die Zahl in der Seitenleiste)
export function dueNow() {
  const now = todayYMD();
  let n = 0;
  for (const p of state.projects) {
    if (p.hidden || p.status === 'fertig') continue;
    n += todoCounts(p).due;
    if (p.deadline && p.deadline <= now) n++;
  }
  return n;
}
// Offene To-dos aller Projekte, dazu Deadlines von Projekten, die bald sind; das Dringendste zuerst.
// Statusfilter und Suche gelten auch hier, fertige Projekte erscheinen nur mit dem Filter „Fertig“.
function todayRows(terms) {
  const rows = [];
  const hit = (p, text) => {
    const s = fold([text, p.name, p.category || ''].join('\n'));
    return terms.every((term) => s.includes(term));
  };
  for (const { p } of baseFiltered([])) {
    if (p.status === 'fertig' && state.view.status !== 'fertig') continue;
    const d = p.status !== 'fertig' && deadlineInfo(p.deadline, p.status);
    if (d && d.diff <= SOON_DAYS && hit(p, t('panel.deadline'))) rows.push({ p, due: p.deadline, diff: d.diff, i: -1 });
    (p.todos || []).forEach((item, i) => {
      if (item.done || !hit(p, item.text)) return;
      const info = deadlineInfo(item.due, '');
      rows.push({ p, item, i, due: item.due || null, diff: info ? info.diff : Infinity });
    });
  }
  const far = '9999-99-99';
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  return rows.sort((a, b) => cmp(a.due || far, b.due || far)
    || Boolean(b.p.pinned) - Boolean(a.p.pinned)
    || PRIO_RANK[a.p.priority] - PRIO_RANK[b.p.priority]
    || cmp(a.p.deadline || far, b.p.deadline || far)
    || collator.compare(a.p.name, b.p.name) || a.i - b.i);
}
export function renderToday(terms) {
  const rows = todayRows(terms);
  const parts = [
    ['overdue', (d) => d < 0],
    ['today', (d) => d === 0],
    ['soon', (d) => d > 0 && d <= SOON_DAYS],
    ['later', (d) => d > SOON_DAYS && d < Infinity],
    ['none', (d) => d === Infinity],
  ];
  const wrap = el('div', 'today todo-zone');
  for (const [key, fits] of parts) {
    const list = rows.filter((r) => fits(r.diff));
    if (!list.length) continue;
    const sec = el('section', `today-group is-${key}`);
    const h = el('h2', 'group-head');
    h.append(el('span', null, t(`today.${key}`)), el('span', 'count', String(list.length)));
    const ul = el('ul', 'today-list');
    ul.append(...list.map((r) => todayItem(r, terms)));
    sec.append(h, ul);
    wrap.appendChild(sec);
  }
  $('grid').replaceChildren(wrap);
  return rows;
}
function todayItem({ p, item, i, due }, terms) {
  const id = p.id;
  const li = el('li', item ? 'today-item todo-item' : 'today-item todo-item is-deadline');
  const project = el('button', 'today-project');
  project.type = 'button';
  project.dataset.id = id;
  project.dataset.act = 'open';
  project.title = t('today.open', { n: p.name });
  const dot = el('span', p.category ? 'dot' : 'dot dot-none');
  if (p.category) dot.style.setProperty('--c', catColor(p.category) || '#a39a8e');
  const name = el('span', 'label');
  name.appendChild(highlight(p.name, terms));
  project.append(dot, name);
  project.addEventListener('click', () => openPanel(id, project));

  if (!item) {
    const info = deadlineInfo(due, p.status);
    const chip = el('span', `due ${info.cls}`);
    chip.title = info.date;
    chip.appendChild(el('span', 'due-text', info.text));
    const mark = el('span', 'today-mark');
    mark.appendChild(icon('calendar'));
    li.append(mark, el('span', 'todo-text', t('today.deadline')), chip, project);
    return li;
  }

  const at = () => todoIndex(id, item, i);
  const cb = el('input');
  cb.type = 'checkbox';
  cb.id = nextTodoId();
  cb.dataset.id = id;
  cb.dataset.act = `todo-check-${i}`;
  cb.addEventListener('change', () => {
    const pos = [...document.querySelectorAll('#grid .today-item input[type="checkbox"]')].indexOf(cb);
    updateTodo(id, at(), { done: true });
    undoToast(id, t('today.done', { t: item.text }), (now) => {
      const k = todoIndex(now, { ...item, done: true }, i);
      if (k >= 0) updateTodo(now, k, { done: false });
    });
    // Die Zeile ist weg: weiter mit der nächsten
    const boxes = document.querySelectorAll('#grid .today-item input[type="checkbox"]');
    if (boxes.length) boxes[Math.min(pos, boxes.length - 1)].focus({ preventScroll: true });
  });
  const text = el('label', 'todo-text');
  text.htmlFor = cb.id;
  text.appendChild(highlight(item.text, terms));
  const field = dueField(item.due || null, {
    label: t('todo.dueOf', { t: item.text }),
    onPick: (v) => updateTodo(id, at(), { due: v || undefined }),
  });
  field.firstChild.dataset.id = id;
  field.firstChild.dataset.act = `todo-due-${i}`;
  li.append(cb, text, field, project);
  return li;
}
