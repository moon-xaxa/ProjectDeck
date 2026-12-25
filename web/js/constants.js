// Konstanten und Betriebssystem

export const STATUS_KEYS = ['idee', 'aktiv', 'pausiert', 'fertig'];
export const PRIO_KEYS = ['hoch', 'mittel', 'niedrig'];
export const START_KEYS = ['none', 'file', 'url'];
export const PRIO_RANK = { hoch: 0, mittel: 1, niedrig: 2 };
export const SORTS = ['deadline', 'priority', 'modified', 'name', 'category'];
export const FILTERS = ['alle', 'idee', 'aktiv', 'pausiert', 'fertig'];
export const CAT_ALL = '__alle';
export const CAT_NONE = '__ohne';
export const CAT_NEW = '__neu';
export const CAT_TODAY = '__heute';   // Seite „Heute“ statt der Karten
// Schlüssel stammen aus der Zeit vor der Umbenennung in ProjectDeck; bleiben, damit Einstellungen erhalten bleiben
export const LS_KEY = 'projektDashboard.view.v2';
export const LANG_KEY = 'projektDashboard.lang';   // 'auto', 'de' oder 'en'
export const HOTKEY_KEY = 'projektDashboard.hotkey';   // '' = aus, sonst einer aus HOTKEYS
export const HOTKEYS = ['Ctrl+Alt+P', 'Ctrl+Alt+O', 'Ctrl+Alt+Space', 'Ctrl+Shift+Space'];
export const QUICK_MAX = 8;         // so viele Treffer zeigt der Schnellöffner
export const SOON_DAYS = 7;         // „Demnächst“ auf der Seite „Heute“
export const URL_RE = /^(https?:\/\/\S+|file:[^\r\n\t]+)$/i;
export const MAX_LINKS = 30;
export const MAX_TODOS = 200;
export const MAX_TODO_LEN = 300;
export const MAX_DESC = 200;
export const SAVE_DELAY = 600;
export const RETRY_DELAY = 5000;    // nach einem Speicherfehler erneut versuchen, dann immer seltener
export const RETRY_MAX = 60000;
export const CLOSE_WAIT = 10000;    // so lange wartet das Fenster beim Schließen auf das Speichern, danach Rückfrage
export const CLOSE_QUIET = 100;     // beim Schließen erst speichern, wenn so lange nichts mehr getippt wurde …
export const CLOSE_QUIET_MAX = 1000;   // … aber höchstens so lange darauf warten
export const TYPE_DELAY = 200;      // Karten beim Tippen erst nach dieser Pause neu zeichnen
export const UNDO_TIME = 8000;      // so lange lässt sich ein gelöschtes To-do oder ein Link zurückholen
export const DAY = 86400000;
export const ICONS = {
  calendar: ['M8 3v3M16 3v3M4 9h16', 'M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z'],
  clock: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 7.5V12l3 2'],
  folder: ['M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h7.5A2.5 2.5 0 0 1 21 9.5v7a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 16.5z'],
  code: ['m8.5 8-4 4 4 4', 'm15.5 8 4 4-4 4'],
  play: ['M7 5.5v13a.8.8 0 0 0 1.2.7l10.4-6.5a.8.8 0 0 0 0-1.4L8.2 4.8A.8.8 0 0 0 7 5.5z'],
  close: ['M6 6l12 12M18 6 6 18'],
  path: ['M4 6h16M4 12h10M4 18h6'],
  relocate: ['M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h7.5A2.5 2.5 0 0 1 21 9.5v7a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 16.5z', 'M10 13h6m-2.5-2.5L16 13l-2.5 2.5'],
  remove: ['M5 12h14'],
  todo: ['M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z', 'm8.5 12 2.5 2.5 4.5-5'],
  chevron: ['m9 6 6 6-6 6'],
  pin: ['M9 4h6l-1 6 3 3v2H7v-2l3-3z', 'M12 15v5'],
};

// ------------------------------------------------------------ Betriebssystem
// Steuert Beispielpfade, Tastenkürzel und die Regeln für Ordnernamen.
export const PLATFORM = (() => {
  const p = ((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || navigator.userAgent || '').toLowerCase();
  if (/mac|iphone|ipad/.test(p)) return 'mac';
  if (/linux|x11|bsd/.test(p)) return 'linux';
  return 'win';
})();
document.documentElement.dataset.platform = PLATFORM;
