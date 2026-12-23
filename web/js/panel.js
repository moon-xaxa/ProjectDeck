// Detail-Panel: Felder und Links

import { api, TAURI } from './api.js';
import { calendar, closeCalendar, openCalendar } from './calendar.js';
import { render } from './cards.js';
import { categories, openCatDialog } from './categories.js';
import { CAT_NEW, MAX_DESC, MAX_LINKS, PRIO_KEYS, STATUS_KEYS, URL_RE } from './constants.js';
import { deadlineInfo, modifiedText, modifiedTooltip } from './dates.js';
import { $, el, icon, option } from './dom.js';
import { fmtNum, prioLabel, statusLabel, t } from './i18n.js';
import { confirmDelete, confirmRemove, openRelocate, toggleHidden } from './projects.js';
import { changed, commitPendingEdit, flushSave, queueSave, setSaveState } from './save.js';
import { loadCandidates, renderStart } from './start.js';
import { cloneMeta, findProject, state } from './state.js';
import { openTarget } from './system.js';
import { reinsert, toast, undoToast } from './toasts.js';
import { renderPanelTodos } from './todos.js';

export function openPanel(id, opener) {
  const p = findProject(id);
  if (!p) return;
  if (state.current && state.current !== id) { commitPendingEdit(); flushSave(); }
  state.current = id;
  state.draft = cloneMeta(p);
  state.lastFocus = opener || document.activeElement;

  showPanelPath(p);
  $('panelMissing').hidden = !p.missing;
  $('panelRelocate').hidden = p.source !== 'manual';
  setSaveState('');
  $('desc').value = state.draft.description;
  $('notes').value = state.draft.notes;
  const link = state.linkInput[id] || {};
  $('linkTitle').value = link.title || '';
  $('linkUrl').value = link.url || '';
  renderCatSel();
  renderSegments();
  renderDeadlineHint();
  renderDescCount();
  renderNotesCount();
  renderLinks();
  renderPanelTodos();
  renderStart(p);
  loadCandidates(p);
  updatePanelMeta();
  renderDangerZone(p);

  const panel = $('panel');
  const backdrop = $('backdrop');
  panel.hidden = false;
  backdrop.hidden = false;
  void panel.offsetWidth;            // Reflow, damit die Einblend-Animation startet
  panel.classList.add('open');
  backdrop.classList.add('open');
  panel.querySelector('.panel-body').scrollTop = 0;
  $('desc').focus({ preventScroll: true });
}
export function showPanelPath(p) {
  $('panelTitle').textContent = p.name;
  $('panelTitle').title = p.path;
  $('panelPath').textContent = p.path;
}
export function closePanel() {
  if (!state.current) return;
  commitPendingEdit();
  flushSave();
  const id = state.current;
  state.current = null;
  state.draft = null;

  const panel = $('panel');
  const backdrop = $('backdrop');
  panel.classList.remove('open');
  backdrop.classList.remove('open');
  const hide = () => {
    if (state.current) return;      // inzwischen wieder geöffnet
    panel.hidden = true;
    backdrop.hidden = true;
  };
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  setTimeout(hide, reduce ? 0 : 220);

  const back = document.querySelector(`#grid [data-id="${CSS.escape(id)}"][data-act="open"]`);
  if (back) back.focus({ preventScroll: true });
  else if (state.lastFocus && document.contains(state.lastFocus)) state.lastFocus.focus();
}
export function updatePanelMeta() {
  const p = findProject(state.current);
  if (!p) return;
  $('panelModified').textContent = p.missing
    ? t('panel.missing')
    : t('panel.modified', { t: modifiedText(p), d: modifiedTooltip(p) });
  $('panelOpenFolder').disabled = p.missing;
  $('panelOpenCode').disabled = p.missing;
}
export function renderDangerZone(p) {
  const hideBtn = $('panelHide');
  hideBtn.textContent = t(p.hidden ? 'panel.unhide' : 'panel.hide');
  hideBtn.title = t(p.hidden ? 'panel.unhideTitle' : 'panel.hideTitle');
  const del = $('panelDelete');
  const hint = $('dangerHint');
  if (p.isDashboard) {
    del.hidden = true;
    hint.textContent = t('danger.self');
  } else if (p.source === 'manual') {
    del.hidden = false;
    $('panelDeleteLabel').textContent = t('panel.removeFromDash');
    hint.textContent = t('danger.removeHint');
  } else {
    del.hidden = false;
    $('panelDeleteLabel').textContent = t('panel.delete');
    hint.textContent = t('danger.deleteHint');
  }
}
export function renderCatSel() {
  if (!state.draft) return;
  const sel = $('catSel');
  sel.replaceChildren(
    option('', t('cat.none')),
    ...categories().map((c) => option(c.name, c.name)),
    option(CAT_NEW, t('panel.newCategory')),
  );
  sel.value = state.draft.category || '';
}
export function renderSegments() {
  buildSegments($('segStatus'), STATUS_KEYS.map((k) => [k, statusLabel(k)]), state.draft.status, (v) => { state.draft.status = v; changed(); });
  buildSegments($('segPriority'), PRIO_KEYS.map((k) => [k, prioLabel(k)]), state.draft.priority, (v) => { state.draft.priority = v; changed(); });
}
export function buildSegments(container, options, value, onPick) {
  const buttons = options.map(([v, label]) => {
    const b = el('button', 'segment', label);
    b.type = 'button';
    b.dataset.v = v;
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(v === value));
    b.tabIndex = v === value ? 0 : -1;
    b.addEventListener('click', () => pick(v, false));
    return b;
  });
  function pick(v, focus) {
    for (const b of buttons) {
      const on = b.dataset.v === v;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
      if (on && focus) b.focus();
    }
    onPick(v);
  }
  container.onkeydown = (e) => {
    const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    if (!(e.key in keys)) return;
    e.preventDefault();
    const idx = buttons.findIndex((b) => b.getAttribute('aria-checked') === 'true');
    const next = buttons[(idx + keys[e.key] + buttons.length) % buttons.length];
    pick(next.dataset.v, true);
  };
  container.replaceChildren(...buttons);
}
export function renderDeadlineHint() {
  const hint = $('deadlineHint');
  const info = deadlineInfo(state.draft.deadline, state.draft.status);
  const btn = $('deadline');
  btn.replaceChildren(icon('calendar'), el('span', null, info ? info.date : t('todo.dueAdd')));
  btn.setAttribute('aria-label', `${t('panel.deadline')}: ${info ? info.date : t('todo.dueAdd')}`);
  btn.classList.toggle('is-empty', !info);
  $('deadlineClear').hidden = !info;
  hint.className = 'hint' + (info && info.cls && info.cls !== 'done' ? ` ${info.cls}` : '');
  hint.textContent = info ? info.text : t('deadline.none');
}
function renderDescCount() {
  $('descCount').textContent = `${$('desc').value.length} / ${MAX_DESC}`;
}
export function renderNotesCount() {
  const n = $('notes').value.length;
  $('notesCount').textContent = t('panel.notesCount', { n: fmtNum.format(n), max: fmtNum.format(20000) });
}
export function renderLinks() {
  const ul = $('linkList');
  const links = state.draft.links;
  if (links.length === 0) {
    ul.replaceChildren(el('li', 'empty-links', t('panel.linksEmpty')));
    return;
  }
  ul.replaceChildren(...links.map((l, i) => {
    const li = el('li');
    const a = el('a', null, l.title || l.url);
    a.href = l.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.title = l.url;
    a.addEventListener('click', (e) => {
      e.preventDefault();
      openLink(l.url);
    });
    const del = el('button', 'icon-btn');
    del.type = 'button';
    del.setAttribute('aria-label', t('panel.linkDelete', { t: l.title || l.url }));
    del.title = t('common.delete');
    del.appendChild(icon('close'));
    del.addEventListener('click', () => {
      const id = state.current;
      state.draft.links.splice(i, 1);
      renderLinks();
      changed();
      undoToast(id, t('link.deleted', { t: l.title || l.url }), (now) => restoreLink(now, l, i));
      const items = ul.querySelectorAll('.icon-btn');
      (items[Math.min(i, items.length - 1)] || $('linkTitle')).focus();
    });
    li.append(a, del);
    return li;
  }));
}
function restoreLink(id, link, i) {
  const open = state.current === id && state.draft;
  const p = findProject(id);
  const links = reinsert(open ? state.draft.links : p.links || [], [[link, i]]);
  if (links.length > MAX_LINKS) { toast(t('link.max', { n: MAX_LINKS })); return; }
  if (open) {
    state.draft.links = links;
    renderLinks();
    changed();
    return;
  }
  // Panel inzwischen zu: direkt speichern
  p.links = links;
  render();
  queueSave(id, { links });
}
async function openLink(url) {
  const id = state.current;
  try {
    await flushSave();                       // Link muss gespeichert sein
    await api('POST', '/api/open', { id, target: 'link', url });
  } catch (e) {
    if (!TAURI && /^https?:/i.test(url)) window.open(url, '_blank', 'noopener');   // Ersatz: neues Fenster
    else toast(e.message);
  }
}
function addLink(e) {
  e.preventDefault();
  let url = $('linkUrl').value.trim();
  let title = $('linkTitle').value.trim();
  if (!url) { toast(t('link.needUrl')); $('linkUrl').focus(); return; }
  if (!/^[a-z][a-z0-9+.-]*:/i.test(url) && /^[^\s/]+\.[^\s/]+/.test(url)) url = `https://${url}`;
  if (!URL_RE.test(url)) {
    toast(t('link.invalid'));
    $('linkUrl').focus();
    return;
  }
  if (state.draft.links.length >= MAX_LINKS) { toast(t('link.max', { n: MAX_LINKS })); return; }
  if (!title) {
    try { title = new URL(url).hostname || url; } catch { title = url; }
  }
  state.draft.links.push({ title: title.slice(0, 200), url });
  $('linkTitle').value = '';
  $('linkUrl').value = '';
  delete state.linkInput[state.current];
  renderLinks();
  changed();
  $('linkTitle').focus();
}

// Felder und Knöpfe im Detail-Panel
export function bindPanel() {
  $('panelClose').addEventListener('click', closePanel);
  $('backdrop').addEventListener('click', closePanel);
  $('panelOpenFolder').addEventListener('click', () => state.current && openTarget(state.current, 'folder'));
  $('panelOpenCode').addEventListener('click', () => state.current && openTarget(state.current, 'vscode'));
  $('panelHide').addEventListener('click', () => state.current && toggleHidden(state.current));
  $('panelDelete').addEventListener('click', () => {
    const p = findProject(state.current);
    if (!p) return;
    if (p.source === 'manual') confirmRemove(p.id); else confirmDelete(p.id);
  });
  $('panelRelocate').addEventListener('click', () => state.current && openRelocate(state.current));
  $('copyPath').addEventListener('click', async () => {
    const text = $('panelPath').textContent;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const r = document.createRange();
      r.selectNodeContents($('panelPath'));
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
      document.execCommand('copy');
      s.removeAllRanges();
    }
    toast(t('panel.copied'), 'info', 1500);
  });

  $('desc').addEventListener('input', (e) => {
    state.draft.description = e.target.value.replace(/[\r\n\t]+/g, ' ');
    renderDescCount();
    changed(true);
  });
  $('catSel').addEventListener('change', (e) => {
    const v = e.target.value;
    if (v === CAT_NEW) {
      e.target.value = state.draft.category || '';
      openCatDialog((name) => {
        if (!state.draft) return;
        state.draft.category = name;
        renderCatSel();
        changed();
      });
      return;
    }
    state.draft.category = v || null;
    changed();
  });
  const setDeadline = (v) => {
    state.draft.deadline = v;
    changed();
  };
  $('deadline').addEventListener('click', (e) => {
    const btn = e.currentTarget;
    if (calendar && calendar.anchor === btn) closeCalendar(true);
    else openCalendar(btn, { value: state.draft.deadline, label: t('panel.deadline'), onPick: setDeadline, alignLeft: true });
  });
  $('deadlineClear').addEventListener('click', () => {
    setDeadline(null);
    $('deadline').focus();            // der Knopf „Entfernen“ ist jetzt weg
  });
  $('notes').addEventListener('input', (e) => {
    state.draft.notes = e.target.value;
    renderNotesCount();
    changed(true);
  });
  $('linkForm').addEventListener('submit', addLink);
  $('linkForm').addEventListener('input', () => {
    state.linkInput[state.current] = { title: $('linkTitle').value, url: $('linkUrl').value };
  });
}
