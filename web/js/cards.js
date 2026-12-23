// Übersicht: Karten, Seitenleiste, leere Zustände

import { catColor, categories } from './categories.js';
import { CAT_ALL, CAT_NONE, CAT_TODAY, TYPE_DELAY } from './constants.js';
import { deadlineInfo, modifiedText, modifiedTooltip } from './dates.js';
import { $, el, icon, option } from './dom.js';
import { prioLabel, statusLabel, t } from './i18n.js';
import { load } from './load.js';
import { openPanel } from './panel.js';
import { postponed } from './pointer.js';
import { confirmRemove, openRelocate } from './projects.js';
import { queueSave } from './save.js';
import { baseFiltered, highlight, inCategory, matchScore, searchTerms, sortList } from './search.js';
import { findProject, saveView, state } from './state.js';
import { openTarget } from './system.js';
import { dueNow, renderToday } from './today.js';
import { buildTodoZone } from './todos.js';

let typeTimer = null;
// Beim Tippen: Die Karten liegen hinter dem Panel und müssen nicht jedem Buchstaben folgen
export function renderSoon() {
  clearTimeout(typeTimer);
  typeTimer = setTimeout(render, TYPE_DELAY);
}
export function render() {
  if (postponed(render)) return;
  clearTimeout(typeTimer);
  // Fokus merken, damit er das Neuzeichnen übersteht
  const active = document.activeElement;
  const focusKey = active && active.dataset && active.dataset.id !== undefined && active.closest('#grid')
    ? { id: active.dataset.id, act: active.dataset.act } : null;

  for (const chip of document.querySelectorAll('#filter .chip')) {
    chip.setAttribute('aria-pressed', String(chip.dataset.status === state.view.status));
  }

  const terms = searchTerms();
  const base = baseFiltered(terms);
  renderSidebar(base);
  const today = state.view.cat === CAT_TODAY;
  document.body.dataset.view = today ? 'today' : 'cards';

  const items = today ? [] : base.filter((x) => inCategory(x.p, state.view.cat));
  const list = sortList(items, terms);
  const grid = $('grid');

  let rows = [];
  if (today) {
    rows = renderToday(terms);
  } else if (state.view.group) {
    const groups = [];
    for (const c of categories()) groups.push({ name: c.name, color: c.color, items: list.filter((p) => p.category === c.name) });
    groups.push({ name: null, color: null, items: list.filter((p) => !p.category) });
    grid.replaceChildren(...groups.filter((g) => g.items.length).map((g) => {
      const sec = el('section', 'group');
      const h = el('h2', 'group-head');
      const dot = el('span', g.name ? 'dot' : 'dot dot-none');
      if (g.color) dot.style.setProperty('--c', g.color);
      h.append(dot, el('span', null, g.name || t('cat.none')), el('span', 'count', String(g.items.length)));
      const g2 = el('div', 'grid');
      g2.replaceChildren(...g.items.map((p) => buildCard(p, terms)));
      sec.append(h, g2);
      return sec;
    }));
  } else {
    const g = el('div', 'grid');
    g.replaceChildren(...list.map((p) => buildCard(p, terms)));
    grid.replaceChildren(g);
  }

  // Leere Zustände
  const empty = $('empty');
  const visibleTotal = state.projects.filter((p) => !p.hidden || state.view.showHidden).length;
  if (!state.loaded) {
    if (state.loadError) showEmpty(state.loadError, t('load.retry'), () => load(true));
    else empty.hidden = true;
  } else if (visibleTotal === 0) {
    showEmpty(t('empty.none'));
  } else if (today) {
    const filtered = state.view.search.trim() || state.view.status !== 'alle';
    if (rows.length) empty.hidden = true;
    else if (filtered) showEmpty(t('today.filter'), t('empty.reset'), () => resetFilters(CAT_TODAY));
    else showEmpty(t('today.empty'));
  } else if (list.length === 0) {
    showEmpty(state.view.search.trim() ? t('empty.noMatch', { q: state.view.search.trim() }) : t('empty.filter'),
      t('empty.reset'), () => resetFilters());
  } else {
    empty.hidden = true;
  }
  $('resultCount').textContent = !state.loaded ? '' : today ? t('today.count', { n: rows.length }) : list.length === visibleTotal
    ? t('count.projects', { n: list.length })
    : t('count.of', { n: list.length, total: visibleTotal });

  // Warnungen (z. B. Scan-Ordner nicht erreichbar)
  const w = $('warnings');
  w.replaceChildren(...state.warnings.map((x) => el('p', null, x.text)));
  w.hidden = state.warnings.length === 0;

  if (focusKey) {
    const sel = `[data-id="${CSS.escape(focusKey.id)}"][data-act="${CSS.escape(focusKey.act || '')}"]`;
    let target = grid.querySelector(sel);
    // To-do verschwunden (gelöscht oder nach „Erledigt“ gewandert): ins Eingabefeld der Liste
    if (!target && /^todo-/.test(focusKey.act || '')) {
      target = grid.querySelector(`[data-id="${CSS.escape(focusKey.id)}"][data-act="todo-new"]`);
    }
    if (target) {
      target.focus({ preventScroll: true });
      if (target.type === 'text') target.setSelectionRange(target.value.length, target.value.length);
    }
  }
}
// Hinweis statt der Karten, auf Wunsch mit Knopf darunter
function showEmpty(text, label, action) {
  const empty = $('empty');
  // Unverändert stehen lassen, damit ein Neuzeichnen dem Knopf nicht den Fokus nimmt
  if (empty.hidden || empty.dataset.key !== `${text}|${label || ''}`) {
    empty.dataset.key = `${text}|${label || ''}`;
    empty.replaceChildren(el('span', null, text));
    if (label) {
      const b = el('button', 'btn', label);
      b.type = 'button';
      b.addEventListener('click', action);
      empty.appendChild(b);
    }
  }
  empty.hidden = false;
}
function resetFilters(cat = CAT_ALL) {
  Object.assign(state.view, { search: '', status: 'alle', cat });
  $('search').value = '';
  saveView();
  render();
  $('search').focus();
}
function renderSidebar(base) {
  const counts = new Map();
  let none = 0;
  for (const { p } of base) {
    if (p.category) counts.set(p.category, (counts.get(p.category) || 0) + 1);
    else none++;
  }
  const due = dueNow();
  const entries = [{ key: CAT_TODAY, label: t('side.today'), count: due, dot: 'dot dot-today', title: t('side.todayTitle', { n: due }) },
    { key: CAT_ALL, label: t('side.all'), count: base.length, dot: 'dot dot-all' }];
  for (const c of categories()) entries.push({ key: c.name, label: c.name, count: counts.get(c.name) || 0, color: c.color });
  entries.push({ key: CAT_NONE, label: t('cat.none'), count: none, dot: 'dot dot-none' });

  $('catList').replaceChildren(...entries.map((e) => {
    const b = el('button', 'cat-item');
    if (e.key === CAT_TODAY && e.count) b.classList.add('is-due');
    b.type = 'button';
    b.dataset.cat = e.key;
    b.setAttribute('aria-current', String(state.view.cat === e.key));
    const dot = el('span', e.dot || 'dot');
    if (e.color) dot.style.setProperty('--c', e.color);
    b.append(dot, el('span', 'label', e.label), el('span', 'count', String(e.count)));
    b.title = e.title || e.label;
    return b;
  }));

  // Dropdown für schmale Fenster
  const sel = $('catSelect');
  sel.replaceChildren(...entries.map((e) => option(e.key, `${e.label} (${e.count})`)));
  sel.value = state.view.cat;

  const hiddenCount = state.projects.filter((p) => p.hidden).length;
  $('hiddenCount').textContent = hiddenCount ? `(${hiddenCount})` : '';
  $('hiddenToggle').checked = state.view.showHidden;
  $('groupToggle').checked = state.view.group;
}
function buildCard(p, terms) {
  const card = el('article', 'card');
  card.dataset.prio = p.priority;
  card.dataset.status = p.status;
  card.dataset.project = p.id;
  if (p.missing) card.classList.add('is-missing');
  if (p.hidden) card.classList.add('is-hidden');

  // Kopf
  const head = el('div', 'card-head');
  const title = el('button', 'card-title');
  title.appendChild(highlight(p.name, terms));
  title.type = 'button';
  title.dataset.id = p.id;
  title.dataset.act = 'open';
  title.setAttribute('aria-haspopup', 'dialog');
  title.title = p.path;
  const badge = el('span', 'badge', statusLabel(p.status));
  badge.dataset.status = p.status;
  const pin = el('button', 'icon-btn card-pin');
  pin.type = 'button';
  pin.dataset.id = p.id;
  pin.dataset.act = 'pin';
  pin.setAttribute('aria-pressed', String(Boolean(p.pinned)));
  pin.setAttribute('aria-label', t('card.pinLabel', { n: p.name }));
  pin.title = t(p.pinned ? 'card.unpin' : 'card.pin');
  pin.appendChild(icon('pin'));
  const right = el('div', 'card-head-right');
  right.append(pin, badge);
  head.append(title, right);

  // Kategorie & Kennzeichen
  const tags = el('div', 'tags');
  if (p.category) {
    const cb = el('span', 'cat-badge', p.category);
    cb.style.setProperty('--c', catColor(p.category) || '#a39a8e');
    tags.appendChild(cb);
  } else {
    tags.appendChild(el('span', 'cat-badge none', t('cat.none')));
  }
  if (p.source === 'manual') {
    const tag = el('span', 'tag', t('tag.manual'));
    tag.title = t('tag.manualTitle');
    tags.appendChild(tag);
  }
  if (p.hidden) tags.appendChild(el('span', 'tag', t('tag.hidden')));

  // Beschreibung (ohne Beschreibung: Notizvorschau)
  let desc;
  const d = (p.description || '').trim();
  const notesText = (p.notes || '').trim();
  if (d) {
    desc = el('p', 'card-desc');
    desc.appendChild(highlight(d, terms));
    desc.title = d;
  } else if (notesText) {
    desc = el('p', 'card-desc is-notes', notesText);
  } else {
    desc = el('p', 'card-desc empty-desc', t('card.noDesc'));
  }

  // Meta
  const meta = el('div', 'card-meta');
  if (p.missing) {
    meta.appendChild(el('p', 'missing-note', t('card.missing')));
    const pl = el('div', 'meta-line');
    pl.appendChild(icon('path'));
    const ps = el('span', 'path', p.path);
    ps.title = p.path;
    pl.appendChild(ps);
    meta.appendChild(pl);
  } else {
    const dl = el('div', 'meta-line deadline');
    dl.appendChild(icon('calendar'));
    const info = deadlineInfo(p.deadline, p.status);
    if (info) {
      if (info.cls) dl.classList.add(info.cls);
      if (info.text) dl.append(el('span', 'strong', info.text), el('span', null, `· ${info.date}`));
      else dl.appendChild(el('span', null, info.date));
    } else {
      dl.appendChild(el('span', null, t('card.noDeadline')));
    }
    const mod = el('div', 'meta-line');
    mod.appendChild(icon('clock'));
    mod.appendChild(el('span', null, t('card.modified', { t: modifiedText(p) })));
    mod.title = modifiedTooltip(p);
    const pr = el('div', 'meta-line');
    pr.appendChild(el('span', 'prio-dot'));
    pr.appendChild(el('span', null, t('card.priority', { p: prioLabel(p.priority) })));
    meta.append(dl, mod, pr);
  }

  // Aktionen
  const actions = el('div', 'card-actions');
  if (p.missing) {
    if (p.source === 'manual') {
      actions.append(
        actionButton(p.id, 'relocate', t('card.relocate'), 'relocate'),
        actionButton(p.id, 'remove', t('common.remove'), 'remove'),
      );
    }
  } else {
    if (p.start) {
      const s = actionButton(p.id, 'start', t('card.start'), 'play');
      s.classList.add('btn-accent', 'btn-start');
      s.title = t(p.start.type === 'url' ? 'card.startOpens' : 'card.startRuns', { v: p.start.value });
      actions.appendChild(s);
    }
    actions.append(
      actionButton(p.id, 'folder', t('card.openFolder'), 'folder'),
      actionButton(p.id, 'vscode', t('card.openCode'), 'code'),
    );
  }

  card.append(head, tags, desc, meta, buildTodoZone(p, terms), actions);
  return card;
}

// ------------------------------------------------------------ Anpinnen
function togglePin(id) {
  const p = findProject(id);
  if (!p) return;
  p.pinned = !p.pinned;
  if (state.current === id && state.draft) state.draft.pinned = p.pinned;
  render();
  queueSave(id, { pinned: p.pinned });
}
function actionButton(id, act, label, iconName) {
  const b = el('button', 'btn');
  b.type = 'button';
  b.dataset.id = id;
  b.dataset.act = act;
  b.append(icon(iconName), document.createTextNode(label));
  return b;
}
// Sorgt dafür, dass ein Projekt nicht durch Filter oder Suche verborgen ist
export function revealProject(id, highlightCard = true) {
  const p = findProject(id);
  if (!p) return null;
  let changedView = false;
  if (state.view.status !== 'alle' && state.view.status !== p.status) { state.view.status = 'alle'; changedView = true; }
  if (!inCategory(p, state.view.cat)) { state.view.cat = CAT_ALL; changedView = true; }
  if (matchScore(p, searchTerms()) < 0) { state.view.search = ''; $('search').value = ''; changedView = true; }
  if (p.hidden && !state.view.showHidden) { state.view.showHidden = true; changedView = true; }
  if (changedView) saveView();
  render();
  const card = document.querySelector(`#grid .card[data-project="${CSS.escape(id)}"]`);
  if (card && highlightCard) {
    card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    card.classList.remove('just-created');
    void card.offsetWidth;
    card.classList.add('just-created');
  }
  return card;
}

// Suche, Filter, Sortierung und Klicks auf die Karten
export function bindCards() {
  const search = $('search');
  search.value = state.view.search;
  let searchTimer = null;
  const applySearch = () => {
    state.view.search = search.value;
    saveView();
    render();
  };
  search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(applySearch, 100);
  });
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (search.value) { search.value = ''; clearTimeout(searchTimer); applySearch(); }
      else search.blur();
    }
  });

  $('filter').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    state.view.status = chip.dataset.status;
    saveView();
    render();
  });

  $('catList').addEventListener('click', (e) => {
    const b = e.target.closest('.cat-item');
    if (!b) return;
    state.view.cat = b.dataset.cat;
    saveView();
    render();
  });
  $('catSelect').addEventListener('change', (e) => {
    state.view.cat = e.target.value;
    saveView();
    render();
  });

  $('groupToggle').addEventListener('change', (e) => { state.view.group = e.target.checked; saveView(); render(); });
  $('hiddenToggle').addEventListener('change', (e) => { state.view.showHidden = e.target.checked; saveView(); render(); });

  const sort = $('sort');
  sort.value = state.view.sort;
  sort.addEventListener('change', () => {
    state.view.sort = sort.value;
    saveView();
    render();
  });

  $('grid').addEventListener('click', (e) => {
    if (e.target.closest('.todo-zone')) return;     // To-do-Liste regelt ihre Klicks selbst
    const btn = e.target.closest('button[data-act]');
    if (btn && btn.dataset.act !== 'open') {
      const { id, act } = btn.dataset;
      if (act === 'relocate') openRelocate(id);
      else if (act === 'remove') confirmRemove(id);
      else if (act === 'pin') togglePin(id);
      else openTarget(id, act);
      return;
    }
    const card = e.target.closest('.card');
    if (card) openPanel(card.dataset.project, card.querySelector('.card-title'));
  });
}
