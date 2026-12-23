// Sprache: Texte, Datums- und Zahlenformate

import { LANG_KEY, PLATFORM, PRIO_KEYS, STATUS_KEYS } from './constants.js';
import { $ } from './dom.js';

// Texte stehen in i18n/de.js und i18n/en.js. Fehlt ein Text im Englischen, wird der deutsche genommen.
// Ein Schlüssel "text@mac" bzw. "text@linux" ersetzt "text" auf diesem System.
const DICTS = window.I18N || {};
export let lang = 'de';
export let fmtDate, fmtDateTime, fmtNum, rtf, collator;
export function langPref() {
  try {
    const v = localStorage.getItem(LANG_KEY);
    return v === 'de' || v === 'en' ? v : 'auto';
  } catch {
    return 'auto';
  }
}
export function resolveLang(pref) {
  if (pref === 'de' || pref === 'en') return pref;
  const langs = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || ''];
  for (const l of langs) {
    const code = String(l).toLowerCase().slice(0, 2);
    if (code === 'de' || code === 'en') return code;
  }
  return 'en';
}
export function setupLang() {
  lang = resolveLang(langPref());
  const locale = lang === 'de' ? 'de-DE' : 'en-GB';
  fmtDate = new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit', year: 'numeric' });
  fmtDateTime = new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  fmtNum = new Intl.NumberFormat(locale);
  rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto', style: 'short' });
  collator = new Intl.Collator(lang, { sensitivity: 'base', numeric: true });
}
// t('schluessel', { name: … }): Text in der aktuellen Sprache, {name} wird ersetzt
export function t(key, vars = {}) {
  const d = DICTS[lang] || {};
  const f = DICTS.de || {};
  const pk = `${key}@${PLATFORM}`;
  let v = d[pk] !== undefined ? d[pk] : d[key];
  if (v === undefined) v = f[pk] !== undefined ? f[pk] : f[key];
  if (v === undefined) return key;
  if (typeof v === 'function') return v(vars);
  return v.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}
// Feste Texte in index.html (data-i18n, data-i18n-ph, data-i18n-title, data-i18n-aria)
export function applyStaticTexts() {
  document.documentElement.lang = lang;
  for (const n of document.querySelectorAll('[data-i18n]')) n.textContent = t(n.dataset.i18n);
  for (const n of document.querySelectorAll('[data-i18n-ph]')) n.placeholder = t(n.dataset.i18nPh);
  for (const n of document.querySelectorAll('[data-i18n-title]')) n.title = t(n.dataset.i18nTitle);
  $('search').setAttribute('aria-keyshortcuts', PLATFORM === 'mac' ? '/ Meta+K' : '/ Control+K');
  for (const n of document.querySelectorAll('[data-i18n-aria]')) n.setAttribute('aria-label', t(n.dataset.i18nAria));
}
export function hasText(key) {
  return (DICTS[lang] || {})[key] !== undefined || (DICTS.de || {})[key] !== undefined;
}
// Fehler vom Server/Rust: { error, code?, params? }. Bekannter Code -> übersetzt, sonst der mitgeschickte Text.
export function errorText(data, status) {
  if (data && data.code && hasText(`err.${data.code}`)) return t(`err.${data.code}`, data.params || {});
  return (data && data.error) || t('err.http', { status });
}
export const statusLabel = (v) => (STATUS_KEYS.includes(v) ? t(`status.${v}`) : v);
export const prioLabel = (v) => (PRIO_KEYS.includes(v) ? t(`prio.${v}`) : v);
setupLang();
