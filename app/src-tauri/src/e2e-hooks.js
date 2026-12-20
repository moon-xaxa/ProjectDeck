// Nur für den automatischen Oberflächentest (tests/e2e): wird ausschließlich im Debug-Build und mit
// PROJECTDECK_E2E=1 vor allen anderen Skripten geladen. Sammelt Fehler aus der Konsole, nicht abgefangene
// Ausnahmen, CSP-Verstöße und alle Toasts, damit der Test sie am Ende prüfen kann.
(function () {
  if (window.__pdE2E) return;
  const rec = (window.__pdE2E = { errors: [], warnings: [], toasts: [] });
  const fmt = (a) => {
    try {
      if (a instanceof Error) return a.stack || a.message;
      return typeof a === 'string' ? a : JSON.stringify(a);
    } catch {
      return String(a);
    }
  };
  for (const [level, list] of [['error', rec.errors], ['warn', rec.warnings]]) {
    const orig = console[level];
    console[level] = function (...args) {
      list.push(`console.${level}: ${args.map(fmt).join(' ')}`);
      return orig.apply(this, args);
    };
  }
  // capture: auch Ladefehler von Skripten, Stilen und Bildern
  window.addEventListener('error', (e) => {
    const t = e.target;
    if (t && t !== window && t.tagName) {
      rec.errors.push(`Laden fehlgeschlagen: <${t.tagName.toLowerCase()}> ${t.src || t.href || ''}`);
      return;
    }
    rec.errors.push(`Ausnahme: ${e.message} @ ${e.filename}:${e.lineno}:${e.colno}`);
  }, true);
  window.addEventListener('unhandledrejection', (e) => rec.errors.push(`Unbehandelte Ablehnung: ${fmt(e.reason)}`));
  document.addEventListener('securitypolicyviolation', (e) => {
    rec.errors.push(`CSP-Verstoß: ${e.violatedDirective} ${e.blockedURI}`);
  });
  document.addEventListener('DOMContentLoaded', () => {
    const box = document.getElementById('toasts');
    if (!box) return;
    new MutationObserver((changes) => {
      for (const c of changes) {
        for (const n of c.addedNodes) {
          if (n.nodeType !== 1) continue;
          rec.toasts.push({ kind: n.classList.contains('info') ? 'info' : 'error', text: n.textContent });
        }
      }
    }).observe(box, { childList: true });
  });
})();
