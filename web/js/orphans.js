// Angaben ohne Ordner

import { api, enqueue } from './api.js';
import { confirmAction } from './confirm.js';
import { $, el, option } from './dom.js';
import { collator, t } from './i18n.js';
import { load } from './load.js';
import { findProject, state } from './state.js';
import { toast } from './toasts.js';

// Angaben zu Ordnern, die es nicht mehr gibt und die das Backend nicht selbst wiedererkannt hat
export async function loadOrphans() {
  try {
    const chain = state.saveChain;
    await chain;
    state.orphans = (await api('GET', '/api/orphans')).orphans || [];
  } catch (e) {
    state.orphans = null;       // PowerShell-Version kennt das nicht: Abschnitt bleibt weg
    if (e.code !== 'unknown_api') $('orphanError').textContent = e.message;
  }
  renderOrphans();
}
export function renderOrphans() {
  const list = state.orphans;
  $('orphanSection').hidden = !list && !$('orphanError').textContent;
  const targets = state.projects.filter((p) => !p.missing).sort((a, b) => collator.compare(a.name, b.name));
  const names = new Map();
  for (const p of targets) names.set(p.name, (names.get(p.name) || 0) + 1);
  $('orphanList').replaceChildren(...(list && list.length ? list.map((o) => {
    const li = el('li');
    const info = el('div', 'orphan-info');
    const parts = [
      o.description,
      o.hasNotes && t('orphan.notes'),
      o.todos && t('orphan.todos', { n: o.todos }),
      o.links && t('orphan.links', { n: o.links }),
    ].filter(Boolean);
    info.append(el('span', 'orphan-name', o.name), el('span', 'set-path', o.path), el('span', 'hint', parts.join(' · ')));
    li.appendChild(info);
    if (!o.parentExists) {
      const tag = el('span', 'tag warn', t('tag.unreachable'));
      tag.title = t('orphan.offline');
      li.appendChild(tag);
    }
    const sel = el('select', 'select');
    sel.setAttribute('aria-label', t('orphan.target', { n: o.name }));
    sel.append(option('', t('orphan.choose')), ...targets.map((p) => option(p.id, names.get(p.name) > 1 ? `${p.name} (${p.path})` : p.name)));
    const assign = el('button', 'btn btn-small', t('orphan.assign'));
    assign.type = 'button';
    assign.disabled = true;
    sel.addEventListener('change', () => { assign.disabled = !sel.value; });
    assign.addEventListener('click', () => {
      const p = findProject(sel.value);
      if (p) confirmAssign(o, p);
    });
    const del = el('button', 'btn btn-small btn-danger', t('common.delete'));
    del.type = 'button';
    del.addEventListener('click', () => confirmAction({
      title: t('orphan.deleteTitle'),
      text: t('orphan.deleteText', { path: o.path }),
      ok: t('common.delete'),
      danger: true,
      action: async () => {
        await enqueue(() => api('POST', '/api/orphans/delete', { path: o.path }));
        await loadOrphans();
      },
    }));
    const actions = el('div', 'orphan-actions');
    actions.append(sel, assign, del);
    li.appendChild(actions);
    return li;
  }) : [el('li', 'empty-row', t('orphan.none'))]));
}
function confirmAssign(o, p) {
  confirmAction({
    title: t('orphan.assignTitle'),
    text: t('orphan.assignText', { from: o.name, to: p.name }),
    ok: t('orphan.assign'),
    action: async () => {
      await enqueue(() => api('POST', '/api/orphans/assign', { from: o.path, to: p.id }));
      await load();
      await loadOrphans();
      toast(t('orphan.assigned', { n: p.name }), 'info', 3500);
    },
  });
}
