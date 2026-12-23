// Lebenszeichen für den PowerShell-Server, Banner bei verlorener Verbindung

import { api, DEMO, TAURI } from './api.js';
import { $ } from './dom.js';

let failedBeats = 0;
function setConnected(ok) {
  if (DEMO) return;      // Demo braucht keinen Server; Heartbeats halten nur einen lokalen Server wach
  failedBeats = ok ? 0 : failedBeats + 1;
  $('banner').hidden = failedBeats < 2;
}

// ------------------------------------------------------------ Heartbeat
// Nur für den PowerShell-Server: Er beendet sich, wenn keine Lebenszeichen mehr kommen. Die App braucht das nicht.
export function startHeartbeat() {
  // Demo von einer statischen Seite: kein Server, der Lebenszeichen braucht
  if (TAURI || (DEMO && !['localhost', '127.0.0.1'].includes(location.hostname))) return;
  // Im Worker, damit Edge den Takt bei minimiertem Fenster nicht drosselt
  const url = `${location.origin}/api/heartbeat`;
  const code = `
    const u = ${JSON.stringify(url)};
    async function beat() {
      try {
        const r = await fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', cache: 'no-store' });
        postMessage(r.ok);
      } catch (e) { postMessage(false); }
    }
    beat();
    setInterval(beat, 5000);`;
  try {
    const worker = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
    worker.onmessage = (e) => setConnected(e.data === true);
    worker.onerror = () => { worker.terminate(); heartbeatFallback(); };
  } catch {
    heartbeatFallback();
  }
}
function heartbeatFallback() {
  const beat = () => api('POST', '/api/heartbeat', {}).then(() => setConnected(true), () => setConnected(false));
  beat();
  setInterval(beat, 5000);
}
