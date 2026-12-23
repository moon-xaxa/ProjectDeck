// Verbindung zum Backend: App (Tauri), Demo oder lokaler Server. Alle Änderungen laufen über enqueue().

import { errorText, langPref, resolveLang, t } from './i18n.js';
import { state } from './state.js';

// In der Tauri-App gehen alle Anfragen an den Rust-Befehl "api" (gleiche Pfade wie beim PowerShell-Server),
// sonst per fetch an den lokalen Server. Fehler kommen in beiden Fällen als Error mit lesbarer Meldung.
export const TAURI = (window.__TAURI__ && window.__TAURI__.core) || null;
// Demo-Modus (web/demo.js): erfundene Projekte, alles bleibt im Browser
export const DEMO = (!TAURI && window.DashboardDemo) ? window.DashboardDemo.create(resolveLang(langPref())) : null;
// e.code: Code vom Backend bzw. 'unreachable'
function apiError(data, status) {
  const e = new Error(errorText(data, status));
  e.code = (data && data.code) || '';
  return e;
}
function unreachable(message) {
  const e = new Error(message || t('err.unreachable'));
  e.code = 'unreachable';
  return e;
}
// Geht vorbei (Datei gesperrt, Platte voll, Server weg): erneut versuchen lohnt sich
export function isTransient(e) {
  return !e.code || ['unreachable', 'internal', 'data_unreadable'].includes(e.code);
}
export async function api(method, path, body) {
  if (DEMO) {
    try {
      return await DEMO.handle(method, path, body === undefined ? null : JSON.parse(JSON.stringify(body)));
    } catch (e) {
      if (e && e.code) throw apiError({ code: e.code, params: e.params }, e.status);
      throw e;
    }
  }
  if (TAURI) {
    try {
      return await TAURI.invoke('api', { method, path, body: body === undefined ? null : body });
    } catch (e) {
      if (e && typeof e === 'object' && (e.code || e.error)) throw apiError(e, 0);
      throw unreachable(typeof e === 'string' ? e : '');
    }
  }
  const opt = { method, headers: {}, cache: 'no-store' };
  if (body !== undefined) {
    opt.headers['Content-Type'] = 'application/json';
    opt.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(path, opt);
  } catch {
    throw unreachable();
  }
  let data = null;
  try { data = await res.json(); } catch { /* keine JSON-Antwort */ }
  if (!res.ok) throw apiError(data, res.status);
  return data;
}
// Jede Änderung geht hier durch: Eine läuft nach der anderen, load() wartet darauf und das Schließen auch.
// In fn nicht auf load() oder ein weiteres enqueue() warten, das würde sich gegenseitig blockieren.
export function enqueue(fn) {
  const p = state.saveChain.then(fn);
  state.saveChain = p.then(() => {}, () => {});
  return p;
}
