// Datum und Zeit als Text

import { DAY } from './constants.js';
import { fmtDate, fmtDateTime, rtf, t } from './i18n.js';

export function parseYMD(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
}
export function deadlineInfo(deadline, status) {
  const d = parseYMD(deadline);
  if (!d) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diff = Math.round((d - today) / DAY);
  // Fertige Projekte: nur das Datum, kein „überfällig“ oder „noch 3 Tage“
  if (status === 'fertig') return { text: '', cls: 'done', date: fmtDate.format(d), diff };
  let text, cls = '';
  if (diff < 0) {
    const n = -diff;
    text = t('deadline.overdue', { n });
    cls = 'overdue';
  } else if (diff === 0) {
    text = t('deadline.today'); cls = 'soon';
  } else if (diff === 1) {
    text = t('deadline.tomorrow'); cls = 'soon';
  } else {
    text = t('deadline.left', { n: diff });
    if (diff <= 3) cls = 'soon';
  }
  return { text, cls, date: fmtDate.format(d), diff };
}
function relTime(iso) {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '–';
  const sec = Math.round((ms - Date.now()) / 1000);
  const abs = Math.abs(sec);
  if (abs < 45) return t('time.justNow');
  if (abs < 3600) return rtf.format(Math.round(sec / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(sec / 3600), 'hour');
  if (abs < 86400 * 30) return rtf.format(Math.round(sec / 86400), 'day');
  if (abs < 86400 * 365) return rtf.format(Math.round(sec / (86400 * 30)), 'month');
  return rtf.format(Math.round(sec / (86400 * 365)), 'year');
}
export function modifiedText(p) {
  return p.lastModifiedPending ? '…' : relTime(p.lastModified);
}
export function modifiedTooltip(p) {
  if (p.lastModifiedPending) return t('mod.pending');
  const ms = Date.parse(p.lastModified);
  const when = Number.isNaN(ms) ? '–' : fmtDateTime.format(new Date(ms));
  let s = `${when} · ${p.lastModifiedFile || t('mod.empty')}`;
  if (p.lastModifiedPartial) s += ` · ${t('mod.partial')}`;
  return s;
}

// ------------------------------------------------------------ Datum eines To-dos
export function toYMD(d) {
  return `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export const todayYMD = () => toYMD(new Date());
