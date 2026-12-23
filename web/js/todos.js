// To-dos auf der Karte und im Panel

import { calendar, closeCalendar, openCalendar } from './calendar.js';
import { render } from './cards.js';
import { MAX_TODO_LEN, MAX_TODOS, SOON_DAYS } from './constants.js';
import { deadlineInfo, todayYMD } from './dates.js';
import { $, el, icon } from './dom.js';
import { t } from './i18n.js';
import { postponed } from './pointer.js';
import { queueSave, setSaveState } from './save.js';
import { fold, highlight } from './search.js';
import { findProject, state } from './state.js';
import { reinsert, toast, undoToast } from './toasts.js';

export function todoCounts(p) {
  const list = p.todos || [];
  const done = list.filter((x) => x.done).length;
  const now = todayYMD();
  const due = list.filter((x) => !x.done && x.due && x.due <= now).length;
  return { total: list.length, done, open: list.length - done, due };
}
function todoSummary(p) {
  const c = todoCounts(p);
  if (!c.total) return t('todo.none');
  return t('todo.summary', c) + (c.due ? ` · ${t('todo.dueCount', { n: c.due })}` : '');
}
// Auf der Karte: Zeile mit dem Stand, ein Klick klappt die Liste auf
export function buildTodoZone(p, terms) {
  const zone = el('div', 'todo-zone');
  const c = todoCounts(p);
  const open = state.todoOpen.has(p.id);
  const tg = el('button', 'todo-toggle');
  tg.type = 'button';
  tg.dataset.id = p.id;
  tg.dataset.act = 'todo-toggle';
  tg.setAttribute('aria-expanded', String(open));
  tg.title = t('todo.toggleTitle');
  if (!c.total) tg.classList.add('is-empty');
  if (c.open) tg.classList.add('has-open');
  if (c.due) tg.classList.add('is-due');
  if (terms.length && (p.todos || []).some((x) => terms.some((term) => fold(x.text).includes(term)))) {
    tg.classList.add('has-match');
    tg.title = `${t('todo.toggleTitle')} – ${t('todo.searchHit')}`;
  }
  tg.append(icon('todo'), el('span', 'todo-sum', todoSummary(p)), icon('chevron'));
  tg.addEventListener('click', () => {
    if (open) state.todoOpen.delete(p.id); else state.todoOpen.add(p.id);
    render();
    const card = document.querySelector(`#grid .card[data-project="${CSS.escape(p.id)}"]`);
    const next = card && card.querySelector(open ? '[data-act="todo-toggle"]' : '[data-act="todo-new"]');
    if (next) next.focus();
  });
  zone.appendChild(tg);
  if (open) zone.appendChild(buildTodoBox(p, false, terms));
  return zone;
}
// Die Liste selbst; inPanel: Texte direkt bearbeitbar
function buildTodoBox(p, inPanel, terms = []) {
  const id = p.id;
  const list = p.todos || [];
  const box = el('div', 'todo-box');
  const openUl = el('ul', 'todo-list');
  const doneItems = [];
  list.forEach((item, i) => {
    if (item.done) doneItems.push([item, i]);
    else openUl.appendChild(todoItem(p, item, i, inPanel, terms));
  });
  if (openUl.children.length) box.appendChild(openUl);

  // Neue Aufgabe
  const form = el('form', 'todo-new');
  form.noValidate = true;
  const input = el('input');
  input.type = 'text';
  input.maxLength = MAX_TODO_LEN;
  input.placeholder = t('todo.newPh');
  input.autocomplete = 'off';
  input.setAttribute('aria-label', t('todo.newLabel'));
  input.dataset.id = id;
  input.dataset.act = 'todo-new';
  const key = `${inPanel ? 'panel' : 'card'}|${id}`;
  input.value = state.todoInput[key] || '';
  input.addEventListener('input', () => { state.todoInput[key] = input.value; });
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || inPanel) return;
    e.preventDefault();
    if (input.value) { input.value = ''; state.todoInput[key] = ''; return; }
    state.todoOpen.delete(id);
    render();
    const tg = document.querySelector(`#grid [data-id="${CSS.escape(id)}"][data-act="todo-toggle"]`);
    if (tg) tg.focus();
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.replace(/[\r\n\t]+/g, ' ').trim();
    if (!text) return;
    const cur = findProject(id);
    if (!cur) return;
    if ((cur.todos || []).length >= MAX_TODOS) { toast(t('todo.max', { n: MAX_TODOS })); return; }
    const due = state.todoDue[key];
    state.todoInput[key] = '';
    delete state.todoDue[key];
    input.value = '';
    setTodos(id, [...(cur.todos || []), { text: text.slice(0, MAX_TODO_LEN), done: false, ...(due ? { due } : {}) }]);
  });
  const holder = el('span', 'due-holder');
  const showDue = () => {
    const field = dueField(state.todoDue[key] || null, {
      label: t('todo.dueNew'),
      clear: true,
      onPick: (v) => {
        state.todoDue[key] = v;
        if (holder.isConnected) { showDue(); input.focus(); return; }
        // Liste wurde neu gezeichnet, während der Kalender offen war
        render();
        renderPanelTodos();
        const now = document.querySelector(`${inPanel ? '#todoPanel' : '#grid'} [data-id="${CSS.escape(id)}"][data-act="todo-new"]`);
        if (now) now.focus();
      },
    });
    field.firstChild.dataset.id = id;
    field.firstChild.dataset.act = 'todo-due-new';
    holder.replaceChildren(field);
  };
  showDue();
  form.append(input, holder);
  box.appendChild(form);

  // Erledigte, eingeklappt
  if (doneItems.length) {
    const isOpen = state.todoDoneOpen.has(id);
    const sum = el('button', 'todo-done-toggle');
    sum.type = 'button';
    sum.dataset.id = id;
    sum.dataset.act = 'todo-done';
    sum.setAttribute('aria-expanded', String(isOpen));
    sum.append(icon('chevron'), el('span', null, t('todo.doneSection', { n: doneItems.length })));
    sum.addEventListener('click', () => {
      if (isOpen) state.todoDoneOpen.delete(id); else state.todoDoneOpen.add(id);
      render();
      renderPanelTodos();
    });
    box.appendChild(sum);
    if (isOpen) {
      const ul = el('ul', 'todo-list is-done-list');
      for (const [item, i] of doneItems) ul.appendChild(todoItem(p, item, i, inPanel, terms));
      const clear = el('button', 'btn btn-small todo-clear', t('todo.clearDone'));
      clear.type = 'button';
      clear.dataset.id = id;
      clear.dataset.act = 'todo-clear';
      clear.addEventListener('click', () => {
        const cur = findProject(id);
        if (cur) removeTodos(id, (cur.todos || []).flatMap((x, k) => (x.done ? [k] : [])));
      });
      box.append(ul, clear);
    }
  }
  return box;
}
let todoUid = 0;
// Eindeutige id für ein Kästchen, damit seine Beschriftung dazu gehört
export function nextTodoId() {
  return `todo-cb-${++todoUid}`;
}
function todoItem(p, item, i, inPanel, terms) {
  const id = p.id;
  const li = el('li', item.done ? 'todo-item is-done' : 'todo-item');
  const cb = el('input');
  cb.type = 'checkbox';
  cb.checked = item.done;
  cb.id = nextTodoId();
  cb.dataset.id = id;
  cb.dataset.act = `todo-check-${i}`;
  // Die Liste kann sich geändert haben, seit dieser Eintrag gezeichnet wurde: Stelle immer neu bestimmen
  const at = () => todoIndex(id, item, i);
  cb.addEventListener('change', () => updateTodo(id, at(), { done: cb.checked }));
  let text;
  if (inPanel) {
    text = el('input', 'todo-text');
    text.type = 'text';
    text.value = item.text;
    text.maxLength = MAX_TODO_LEN;
    text.setAttribute('aria-label', t('todo.edit'));
    text.dataset.id = id;
    text.dataset.act = `todo-text-${i}`;
    cb.setAttribute('aria-label', item.text);
    text.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); text.blur(); } });
    text.addEventListener('change', () => {
      const v = text.value.replace(/[\r\n\t]+/g, ' ').trim().slice(0, MAX_TODO_LEN);
      if (!v) { removeTodos(id, [at()]); return; }
      // Nur der Text ändert sich: Liste stehen lassen, sonst verlöre das nächste Feld den Fokus
      updateTodo(id, at(), { text: v }, true);
      item = { ...item, text: v };
      text.value = v;
      cb.setAttribute('aria-label', v);
      del.setAttribute('aria-label', t('todo.delete', { t: v }));
    });
  } else {
    text = el('label', 'todo-text');
    text.htmlFor = cb.id;
    text.appendChild(highlight(item.text, terms));
    text.title = item.text;
  }
  const del = el('button', 'icon-btn todo-del');
  del.type = 'button';
  del.title = t('common.delete');
  del.setAttribute('aria-label', t('todo.delete', { t: item.text }));
  del.dataset.id = id;
  del.dataset.act = `todo-del-${i}`;
  del.appendChild(icon('close'));
  del.addEventListener('click', () => removeTodos(id, [at()]));
  const due = dueField(item.due || null, {
    label: t('todo.dueOf', { t: item.text }),
    done: item.done,
    clear: inPanel,
    onPick: (v) => updateTodo(id, at(), { due: v || undefined }),
  });
  due.firstChild.dataset.id = id;
  due.firstChild.dataset.act = `todo-due-${i}`;
  li.append(cb, text, due, del);
  return li;
}
// Aktuelle Stelle eines gezeichneten To-dos (bei gleichen die nächstgelegene), -1 wenn es weg ist
export function todoIndex(id, item, i) {
  const list = (findProject(id) || {}).todos || [];
  let best = -1;
  list.forEach((x, k) => {
    if (x.text === item.text && x.done === item.done && (x.due || '') === (item.due || '') && (best < 0 || Math.abs(k - i) < Math.abs(best - i))) best = k;
  });
  return best;
}
// Kalender-Knopf, der auch das gewählte Datum zeigt
export function dueField(due, { label, onPick, clear = false, done = false }) {
  const wrap = el('span', due ? 'due' : 'due is-empty');
  const btn = el('button', 'due-btn');
  btn.type = 'button';
  btn.appendChild(icon('calendar'));
  btn.setAttribute('aria-label', label);
  btn.title = t('todo.dueAdd');
  const info = due && deadlineInfo(due, done ? 'fertig' : '');
  if (info) {
    const text = info.text && info.diff <= SOON_DAYS ? info.text : info.date;
    if (info.cls) wrap.classList.add(info.cls);
    btn.appendChild(el('span', null, text));
    btn.setAttribute('aria-label', `${label}: ${info.date}${info.text ? `, ${info.text}` : ''}`);
    btn.title = info.date;
  }
  btn.setAttribute('aria-haspopup', 'dialog');
  btn.addEventListener('click', () => {
    if (calendar && calendar.anchor === btn) closeCalendar(true);
    else openCalendar(btn, { value: due, label, onPick });
  });
  wrap.append(btn);
  if (due && clear) {
    const x = el('button', 'icon-btn due-clear');
    x.type = 'button';
    x.title = t('todo.dueClear');
    x.setAttribute('aria-label', t('todo.dueClear'));
    x.appendChild(icon('close'));
    x.addEventListener('click', () => onPick(null));
    wrap.appendChild(x);
  }
  return wrap;
}
export function updateTodo(id, i, change, keepPanel = false) {
  const p = findProject(id);
  if (!p || !p.todos || !p.todos[i]) { render(); renderPanelTodos(); return; }
  setTodos(id, p.todos.map((x, k) => (k === i ? { ...x, ...change } : x)), keepPanel);
}
function removeTodos(id, indexes) {
  const p = findProject(id);
  if (!p || !p.todos) return;
  const removed = indexes.filter((i) => p.todos[i]).map((i) => [p.todos[i], i]);
  if (!removed.length) return;
  setTodos(id, p.todos.filter((x, k) => !indexes.includes(k)));
  undoToast(id, removed.length === 1 ? t('todo.deleted', { t: removed[0][0].text }) : t('todo.deletedMany', { n: removed.length }), (now) => {
    const list = reinsert(findProject(now).todos || [], removed);
    if (list.length > MAX_TODOS) toast(t('todo.max', { n: MAX_TODOS }));
    else setTodos(now, list);
  });
}
// Einzige Stelle, die To-dos ändert (Karte und Panel): sofort anzeigen und speichern
function setTodos(id, todos, keepPanel = false) {
  const p = findProject(id);
  if (!p) return;
  p.todos = todos;
  if (state.current === id && state.draft) state.draft.todos = todos.map((x) => ({ ...x }));
  render();
  if (keepPanel) renderPanelTodoSum(p);
  else renderPanelTodos();
  if (state.current === id) setSaveState('…');
  queueSave(id, { todos });
}
export function renderPanelTodos() {
  const wrap = $('todoPanel');
  const p = state.current && findProject(state.current);
  if (!p || postponed(renderPanelTodos)) return;
  const active = document.activeElement;
  const act = wrap.contains(active) ? active.dataset.act : null;
  wrap.replaceChildren(buildTodoBox(p, true));
  renderPanelTodoSum(p);
  if (act) {
    const target = wrap.querySelector(`[data-act="${CSS.escape(act)}"]`) || wrap.querySelector('[data-act="todo-new"]');
    if (target) {
      target.focus({ preventScroll: true });
      if (target.type === 'text') target.setSelectionRange(target.value.length, target.value.length);
    }
  }
}
function renderPanelTodoSum(p) {
  if (state.current === p.id) $('todoPanelSum').textContent = todoCounts(p).total ? `· ${todoSummary(p)}` : '';
}
