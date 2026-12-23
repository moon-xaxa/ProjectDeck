// Kalender zum Auswählen eines Datums

import { parseYMD, todayYMD, toYMD } from './dates.js';
import { el, icon } from './dom.js';
import { lang, t } from './i18n.js';

// Eigene Auswahl statt der des Systems: sieht überall gleich aus. Sie hängt am body, damit sie das Neuzeichnen der
// Karten und des Panels übersteht.
export let calendar = null;         // offener Kalender: { anchor, close }
export function closeCalendar(focus = false) {
  if (calendar) calendar.close(focus);
}
// Erster Tag der Woche (0 = Sonntag): deutsch immer Montag, sonst wie im System üblich
function weekStart() {
  if (lang === 'de') return 1;
  try {
    const l = new Intl.Locale(navigator.language);
    return (l.getWeekInfo ? l.getWeekInfo() : l.weekInfo).firstDay % 7;
  } catch {
    return 1;
  }
}
export function openCalendar(anchor, { value, label, onPick, alignLeft = false }) {
  closeCalendar();
  const locale = lang === 'de' ? 'de-DE' : 'en-GB';
  const fmtMonth = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' });
  const fmtDay = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const fmtWeekday = new Intl.DateTimeFormat(locale, { weekday: 'short' });
  const start = weekStart();
  const plusDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  // 31. Januar + 1 Monat = letzter Tag im Februar
  const plusMonths = (d, n) => {
    const last = new Date(d.getFullYear(), d.getMonth() + n + 1, 0).getDate();
    return new Date(d.getFullYear(), d.getMonth() + n, Math.min(d.getDate(), last));
  };
  const today = parseYMD(todayYMD());
  let at = parseYMD(value) || today;      // Tag, auf dem der Fokus liegt; bestimmt den Monat

  const box = el('div', 'cal');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', label);
  const button = (cls, text, run) => {
    const b = el('button', cls, text);
    b.type = 'button';
    b.addEventListener('click', run);
    return b;
  };
  const arrow = (cls, key, n) => {
    const b = button(`icon-btn ${cls}`, null, () => { at = plusMonths(at, n); draw(); });
    b.title = t(key);
    b.setAttribute('aria-label', t(key));
    b.appendChild(icon('chevron'));
    return b;
  };
  const title = el('div', 'cal-title');
  title.setAttribute('aria-live', 'polite');
  const head = el('div', 'cal-head');
  head.append(arrow('cal-prev', 'cal.prev', -1), title, arrow('cal-next', 'cal.next', 1));
  const week = el('div', 'cal-week');
  week.setAttribute('aria-hidden', 'true');
  // 1. Januar 2023 war ein Sonntag
  for (let i = 0; i < 7; i++) week.appendChild(el('span', null, fmtWeekday.format(new Date(2023, 0, 1 + start + i)).replace('.', '').slice(0, 2)));
  const days = el('div', 'cal-days');
  const foot = el('div', 'cal-foot');
  foot.append(
    button('cal-quick', t('cal.today'), () => pick(toYMD(today))),
    button('cal-quick', t('cal.tomorrow'), () => pick(toYMD(plusDays(today, 1)))),
    button('cal-quick', t('cal.week'), () => pick(toYMD(plusDays(today, 7)))),
  );
  if (value) foot.appendChild(button('cal-quick cal-clear', t('todo.dueClear'), () => pick(null)));
  box.append(head, week, days, foot);

  // Immer sechs Wochen, damit die Höhe beim Blättern gleich bleibt
  function draw(focus = false) {
    title.textContent = fmtMonth.format(at);
    const first = new Date(at.getFullYear(), at.getMonth(), 1);
    const from = plusDays(first, -((first.getDay() - start + 7) % 7));
    days.replaceChildren();
    for (let i = 0; i < 42; i++) {
      const d = plusDays(from, i);
      const v = toYMD(d);
      const b = button('cal-day', String(d.getDate()), () => pick(v));
      b.dataset.date = v;
      b.tabIndex = v === toYMD(at) ? 0 : -1;
      b.setAttribute('aria-label', fmtDay.format(d));
      b.setAttribute('aria-pressed', String(v === value));
      if (d.getMonth() !== at.getMonth()) b.classList.add('is-other');
      if (v === toYMD(today)) { b.classList.add('is-today'); b.setAttribute('aria-current', 'date'); }
      days.appendChild(b);
    }
    if (focus) days.querySelector('[tabindex="0"]').focus({ preventScroll: true });
  }

  // Der Knopf kann inzwischen neu gezeichnet sein
  const area = anchor.closest('#todoPanel') ? '#todoPanel' : '#grid';
  const { id, act } = anchor.dataset;
  const knob = () => (anchor.isConnected ? anchor : document.querySelector(`${area} [data-id="${CSS.escape(id)}"][data-act="${CSS.escape(act)}"]`));

  // Unter dem Knopf, sonst darüber; immer ganz im Fenster
  function place() {
    const k = knob();
    if (!k) return;
    const r = k.getBoundingClientRect();
    const [w, h] = [box.offsetWidth, box.offsetHeight];
    const below = r.bottom + 6;
    const above = r.top - h - 6;
    const top = below + h > innerHeight - 8 && above >= 8 ? above : below;
    box.style.left = `${Math.max(8, Math.min(alignLeft ? r.left : r.right - w, innerWidth - w - 8))}px`;
    box.style.top = `${Math.max(8, Math.min(top, innerHeight - h - 8))}px`;
  }

  function close(focus) {
    calendar = null;
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('scroll', place, true);
    document.removeEventListener('transitionend', place, true);
    window.removeEventListener('resize', place);
    box.remove();
    const k = knob();
    if (k) {
      k.removeAttribute('aria-expanded');
      if (focus) k.focus({ preventScroll: true });
    }
  }

  function pick(v) {
    close(true);
    if ((v || null) !== (value || null)) onPick(v);
  }

  function outside(e) {
    if (!box.contains(e.target) && !anchor.contains(e.target)) close(false);
  }

  box.addEventListener('keydown', (e) => {
    // Strg+P und Ähnliches gilt weiter, alles andere bleibt im Kalender (Esc schließt sonst das Panel dahinter)
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); close(true); return; }
    if (e.key === 'Tab') {
      const stops = [...box.querySelectorAll('button')].filter((b) => b.tabIndex >= 0);
      const i = stops.indexOf(document.activeElement);
      e.preventDefault();
      stops[(i + (e.shiftKey ? -1 : 1) + stops.length) % stops.length].focus();
      return;
    }
    if (!e.target.classList.contains('cal-day')) return;
    const inWeek = (at.getDay() - start + 7) % 7;
    const next = {
      ArrowLeft: () => plusDays(at, -1),
      ArrowRight: () => plusDays(at, 1),
      ArrowUp: () => plusDays(at, -7),
      ArrowDown: () => plusDays(at, 7),
      Home: () => plusDays(at, -inWeek),
      End: () => plusDays(at, 6 - inWeek),
      PageUp: () => plusMonths(at, e.shiftKey ? -12 : -1),
      PageDown: () => plusMonths(at, e.shiftKey ? 12 : 1),
    }[e.key];
    if (!next) return;
    e.preventDefault();
    at = next();
    draw(true);
  });

  calendar = { anchor, close };
  anchor.setAttribute('aria-expanded', 'true');
  draw();
  document.body.appendChild(box);
  place();
  days.querySelector('[tabindex="0"]').focus({ preventScroll: true });
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('scroll', place, true);
  document.addEventListener('transitionend', place, true);     // das Panel fährt vielleicht gerade noch herein
  window.addEventListener('resize', place);
}
