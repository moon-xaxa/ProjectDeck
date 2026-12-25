// Fälle der Oberflächentests, siehe harness.js. Namen der Projekte und Kategorien stammen aus web/demo.js.
/* global test, check, same, sleep, fault */
'use strict';

const SAVE = 'PUT /api/project';
const LIST = 'GET /api/projects';
const CATS = 'PUT /api/settings/categories';
const todoTexts = (page) => page.$$('#todoPanel .todo-list .todo-text').map((x) => x.value);
const catInputs = (page) => page.$$('#catEditList input');

// ------------------------------------------------------------ Speichern

test('fehlgeschlagenes Speichern wird wiederholt und übersteht Schließen des Panels und Neuladen', async (page, backend) => {
  let broken = true;
  backend.fail = (key) => (broken && key === SAVE ? fault('internal') : null);
  await page.open('Haushaltsbuch');
  page.type('#notes', 'darf nicht verloren gehen');
  await page.click('#panelClose');
  await page.until(() => backend.count(SAVE) === 1, 'erster Versuch');
  await page.click('#refresh');
  await page.until(() => backend.count(LIST) >= 2, 'neu geladen');
  await sleep(100);
  await page.open('Haushaltsbuch');
  same(page.$('#notes').value, 'darf nicht verloren gehen', 'Text nach dem Neuladen');
  same(page.toasts().filter((x) => x.includes('Speichern fehlgeschlagen')).length, 1, 'nur eine Meldung');
  broken = false;
  await page.until(() => backend.saved.length, 'automatisch erneut gespeichert', 12000);
  same(backend.saved[0].notes, 'darf nicht verloren gehen', 'gespeicherter Text');
  await page.until(() => page.toasts().includes('Jetzt ist alles gespeichert.'), 'Entwarnung');
});

test('To-do auf der Karte: Fehler wird wiederholt, spätere Änderungen kommen mit', async (page, backend) => {
  let broken = true;
  backend.fail = (key) => (broken && key === SAVE ? fault('data_unreadable', { detail: 'gesperrt' }) : null);
  await page.click(page.card('Wetter-App').querySelector('.todo-toggle'));
  const box = () => page.card('Wetter-App').querySelectorAll('.todo-list:not(.is-done-list) input[type="checkbox"]');
  await page.click(box()[0]);
  await page.until(() => backend.count(SAVE) === 1, 'Fehlversuch');
  broken = false;
  await page.click(box()[0]);
  await page.until(() => backend.saved.length, 'gespeichert');
  same(backend.saved.at(-1).todos.map((x) => x.done), [true, true, true, true], 'beide Haken gespeichert');
});

test('abgelehnte Werte werden gemeldet, nicht endlos wiederholt', async (page, backend) => {
  backend.fail = (key) => (key === SAVE ? fault('invalid_deadline') : null);
  await page.open('Haushaltsbuch');
  page.type('#notes', 'x');
  await page.until(() => page.toasts().some((x) => x.includes('Ungültige Deadline')), 'Meldung');
  await sleep(5500);
  same(backend.count(SAVE), 1, 'Anzahl Versuche');
  // Beim Schließen wird trotzdem gefragt
  backend.closeWindow();
  await page.until(() => page.dialog('confirmDialog'), 'Rückfrage');
  same(backend.count('close_ready'), 0, 'Fenster noch offen');
});

test('gelöschte Kategorie verhindert das Speichern der übrigen Felder nicht', async (page, backend) => {
  backend.fail = (key, body) => (key === SAVE && body.category ? fault('category_unknown', { name: body.category }) : null);
  await page.open('Haushaltsbuch');
  page.type('#notes', 'bleibt');
  await page.until(() => backend.saved.length, 'gespeichert');
  same([backend.saved[0].notes, 'category' in backend.saved[0]], ['bleibt', false], 'Rest gespeichert');
});

test('Startziel: ein gescheitertes altes überschreibt später nicht das neue', async (page, backend) => {
  let broken = true;
  backend.fail = (key, body) => (broken && key === SAVE && body.start ? fault('internal') : null);
  await page.open('Haushaltsbuch');
  await page.click('#segStart [data-v="url"]');
  const enter = async (url) => {
    page.type('#startUrlInput', url);
    page.key('Enter');
    await sleep(0);
  };
  await enter('http://localhost:1111');
  await page.until(() => backend.count(SAVE) === 1, 'Fehlversuch');
  broken = false;
  await enter('http://localhost:2222');
  await page.until(() => backend.saved.length === 1, 'neues Ziel gespeichert');
  await sleep(100);
  const calm = page.toasts().includes('Jetzt ist alles gespeichert.');
  await sleep(5500);       // so lange dauert es bis zum automatischen neuen Versuch
  same(backend.saved.map((x) => x.start.value), ['http://localhost:2222'], 'gespeicherte Startziele');
  check(calm, 'Entwarnung fehlt');
});

test('Export wartet auf eine Änderung, die gerade gespeichert wird', { delay: (key) => (key === CATS ? 300 : 0) }, async (page, backend) => {
  // Der Schein-Server kann nicht exportieren; hier zählt nur die Reihenfolge
  backend.fail = (key) => (key === 'POST /api/export-file' ? fault('internal') : null);
  await page.click('#openSettings');
  page.type(catInputs(page)[0], 'Beruf');
  await page.click('#exportBtn');
  await page.until(() => backend.count('POST /api/export-file') === 1, 'exportiert');
  check(backend.calls.indexOf(CATS) >= 0 && backend.calls.indexOf(CATS) < backend.calls.indexOf('POST /api/export-file'), `Reihenfolge: ${backend.calls.join(', ')}`);
});

test('Projekt verschwunden: Hinweis statt stillem Verlust', async (page, backend) => {
  const id = page.project('Haushaltsbuch');
  await page.open('Haushaltsbuch');
  backend.fail = (key, body) => (key === SAVE && body.id === id ? fault('project_not_found') : null);
  backend.change = (key, data) => (key === LIST ? { ...data, projects: data.projects.filter((p) => p.id !== id) } : data);
  page.type('#notes', 'zu spät');
  await page.until(() => page.toasts().some((x) => x.includes('„Haushaltsbuch“ ist nicht mehr in der Liste')), 'Hinweis');
});

// ------------------------------------------------------------ Fenster schließen

test('Schließen wartet auf langsames Speichern', { delay: (key) => (key === SAVE ? 1200 : 0) }, async (page, backend) => {
  await page.open('Haushaltsbuch');
  page.type('#notes', 'kurz vor Schluss');
  backend.closeWindow();
  await page.until(() => backend.count('close_ack'), 'sofortige Antwort an Rust', 300);
  await page.until(() => backend.count('close_ready'), 'Fenster zu', 4000);
  same(backend.saved.at(-1).notes, 'kurz vor Schluss', 'vorher gespeichert');
  check(backend.calls.indexOf(SAVE) < backend.calls.indexOf('close_ready'), 'erst speichern, dann schließen');
});

test('Schließen fragt nach, wenn nicht gespeichert werden kann', async (page, backend) => {
  let broken = true;
  backend.fail = (key) => (broken && key === SAVE ? fault('internal') : null);
  await page.open('Haushaltsbuch');
  page.type('#notes', 'wichtig');
  backend.closeWindow();
  await page.until(() => page.dialog('confirmDialog'), 'Rückfrage');
  check(page.$('#confirmText').textContent.includes('Haushaltsbuch'), 'nennt das Projekt');
  same(backend.count('close_ready'), 0, 'Fenster bleibt offen');
  await page.click('#confirmCancel');
  // Zweiter Versuch, jetzt klappt das Speichern: ohne Frage schließen
  broken = false;
  backend.closeWindow();
  await page.until(() => backend.count('close_ready') === 1, 'Fenster zu');
  same(backend.saved.at(-1).notes, 'wichtig', 'gespeichert');
});

test('„Trotzdem schließen“ schließt', async (page, backend) => {
  backend.fail = (key) => (key === SAVE ? fault('internal') : null);
  await page.open('Haushaltsbuch');
  page.type('#notes', 'egal');
  backend.closeWindow();
  await page.until(() => page.dialog('confirmDialog'), 'Rückfrage');
  await page.click('#confirmOk');
  await page.until(() => backend.count('close_ready') === 1, 'Fenster zu');
});

test('Schließen speichert auch einen gerade getippten Kategorienamen', { delay: (key) => (key === CATS ? 300 : 0) }, async (page, backend) => {
  await page.click('#openSettings');
  page.type(catInputs(page)[0], 'Beruf');
  backend.closeWindow();
  await page.until(() => backend.count('close_ready'), 'Fenster zu');
  check(backend.calls.indexOf(CATS) >= 0 && backend.calls.indexOf(CATS) < backend.calls.indexOf('close_ready'), 'Kategorie vorher gespeichert');
});

test('Schließen: Text, der während des Speicherns ankommt, wird auch gespeichert', { delay: (key) => (key === SAVE ? 300 : 0) }, async (page, backend) => {
  await page.open('Haushaltsbuch');
  page.type('#notes', 'Anfang');
  backend.closeWindow();
  await page.until(() => backend.count('close_ack'), 'Antwort an Rust');
  await sleep(250);        // das Speichern läuft noch
  page.type('#notes', 'Anfang und Ende');
  await page.until(() => backend.count('close_ready'), 'Fenster zu', 4000);
  same(backend.saved.at(-1).notes, 'Anfang und Ende', 'zuletzt gespeichert');
});

// Unter Linux überholt die Schließen-Nachricht Tasten, die WebKit noch nicht zugestellt hat
test('Schließen wartet auf Tasten, die erst danach ankommen', async (page, backend) => {
  await page.open('Haushaltsbuch');
  page.type('#notes', 'letz');
  backend.closeWindow();
  for (const text of ['letzt', 'letzte', 'letzter']) {
    await sleep(30);
    page.type('#notes', text);
  }
  await page.until(() => backend.count('close_ready'), 'Fenster zu');
  same(backend.saved.at(-1).notes, 'letzter', 'zuletzt gespeichert');
});

test('Schließen wartet auch bei To-do-Texten auf die letzten Tasten', async (page, backend) => {
  await page.open('Wetter-App');
  const field = page.$('#todoPanel .todo-list .todo-text');
  page.type(field, 'letz');
  backend.closeWindow();
  await sleep(30);
  // Wie echte Tasten: Der Text landet nur im Feld, solange es den Fokus hat
  if (page.doc.activeElement === field) page.type(field, 'letzter');
  await page.until(() => backend.count('close_ready'), 'Fenster zu');
  check(backend.saved.at(-1).todos.some((x) => x.text === 'letzter'), `gespeichert: ${JSON.stringify(backend.saved.at(-1).todos)}`);
});

// ------------------------------------------------------------ Laden

test('langsames Laden bringt ein gelöschtes Projekt nicht zurück', async (page, backend) => {
  await page.until(() => backend.count(LIST) >= 1, 'erstes Laden');
  await page.open('Foto-Backup');
  backend.delay = (key) => (key === LIST ? 500 : 0);
  page.$('#refresh').click();
  await sleep(100);
  await page.click('#panelDelete');
  await page.click('#confirmOk');
  await page.until(() => !page.card('Foto-Backup'), 'Karte weg');
  const n = backend.count(LIST);
  await page.until(() => backend.count(LIST) >= n + 2, 'beide Ladevorgänge fertig');
  await sleep(50);
  check(!page.card('Foto-Backup'), 'Karte bleibt weg');
});

test('langsames Laden macht Ausblenden nicht rückgängig', async (page, backend) => {
  await page.open('Foto-Backup');
  backend.delay = (key) => (key === LIST ? 500 : 0);
  page.$('#refresh').click();
  await sleep(100);
  await page.click('#panelHide');
  await page.until(() => !page.card('Foto-Backup'), 'ausgeblendet');
  const n = backend.count(LIST);
  await page.until(() => backend.count(LIST) >= n + 2, 'Laden fertig');
  await sleep(50);
  check(!page.card('Foto-Backup'), 'bleibt ausgeblendet');
});

test('von zwei Ladevorgängen gilt der neuere', async (page, backend) => {
  let n = 0;
  backend.delay = (key) => (key === LIST && ++n === 1 ? 500 : 0);
  let k = 0;
  backend.change = (key, data) => {
    if (key !== LIST) return data;
    const name = ++k === 1 ? 'alter Stand' : 'neuer Stand';
    return { ...data, projects: data.projects.map((p) => (p.name === 'Foto-Backup' ? { ...p, description: name } : p)) };
  };
  page.$('#refresh').click();
  await sleep(50);
  page.$('#refresh').click();
  await sleep(800);
  same(page.card('Foto-Backup').querySelector('.card-desc').textContent, 'neuer Stand', 'angezeigter Stand');
});

test('umbenannter Ordner: offenes Panel arbeitet mit dem neuen Pfad weiter', async (page, backend) => {
  const from = page.project('Haushaltsbuch');
  const to = from.replace('Haushaltsbuch', 'Kassenbuch');
  await page.open('Haushaltsbuch');
  backend.change = (key, data) => (key !== LIST ? data : {
    ...data,
    projects: data.projects.map((p) => (p.id === from ? { ...p, id: to, path: to, name: 'Kassenbuch' } : p)),
    moved: [{ from, to }],
  });
  backend.fail = (key, body) => (key === SAVE && body.id === from ? fault('project_not_found') : null);
  backend.send = (key, body) => (key === SAVE ? { ...body, id: from } : body);
  page.type('#notes', 'nach dem Umbenennen');
  await page.until(() => page.$('#panelTitle').textContent === 'Kassenbuch', 'neuer Name im Panel');
  same(page.$('#notes').value, 'nach dem Umbenennen', 'Text bleibt');
  check(page.toasts().some((x) => x.includes('heißt jetzt „Kassenbuch“')), 'Hinweis auf die Umbenennung');
  await page.until(() => backend.saved.length, 'unter dem neuen Pfad gespeichert', 8000);
  same([backend.saved[0].id, backend.saved[0].notes], [to, 'nach dem Umbenennen'], 'gespeichert');
});

// ------------------------------------------------------------ Verlorene Klicks

test('To-do-Text ändern und direkt ein anderes abhaken: beides gespeichert', async (page, backend) => {
  await page.open('Bachelorarbeit');
  page.type(page.$$('#todoPanel .todo-text')[0], 'Kapitel 3 kürzen');
  await page.click(page.$$('#todoPanel input[type="checkbox"]')[1], 200);
  await page.until(() => backend.saved.length >= 2, 'gespeichert');
  same(backend.saved.at(-1).todos.slice(0, 3).map((x) => [x.text, x.done]),
    [['Kapitel 3 kürzen', false], ['Literaturliste ergänzen', true], ['Messungen wiederholen', false]], 'To-dos');
});

test('To-do-Text leeren und direkt ein anderes löschen: das richtige verschwindet', async (page) => {
  await page.open('Bachelorarbeit');
  page.type(page.$$('#todoPanel .todo-text')[0], '');
  await page.click(page.$$('#todoPanel .todo-del')[1], 200);
  await page.until(() => todoTexts(page).length === 1, 'zwei gelöscht');
  same(todoTexts(page), ['Messungen wiederholen'], 'übrige Aufgabe');
});

test('nach einer Textänderung behält das nächste Feld den Fokus', async (page) => {
  await page.open('Bachelorarbeit');
  const [first, second] = page.$$('#todoPanel .todo-text');
  page.type(first, 'geändert');
  second.focus();
  await sleep(200);
  check(second.isConnected && page.doc.activeElement === second, 'Fokus im zweiten Feld');
});

test('Kategorie umbenennen und direkt „Löschen“ klicken: fragt mit dem neuen Namen', async (page, backend) => {
  await page.click('#openSettings');
  page.type(catInputs(page)[0], 'Beruf');
  await page.click(page.$$('#catEditList .btn-danger')[0], 200);
  await page.until(() => page.dialog('confirmDialog'), 'Rückfrage');
  check(page.$('#confirmText').textContent.includes('Beruf'), 'neuer Name in der Frage');
  await page.click('#confirmOk');
  await page.until(() => catInputs(page).length === 2, 'Kategorie gelöscht');
  same(catInputs(page).map((x) => x.value), ['Uni', 'Privat'], 'übrige Kategorien');
  same(backend.count(CATS), 2, 'umbenannt und gelöscht');
});

test('zwei Kategorien schnell nacheinander umbenennen: angefangener Text bleibt', { delay: (key) => (key === CATS ? 250 : 0) }, async (page) => {
  await page.click('#openSettings');
  page.type(catInputs(page)[0], 'Beruf');
  page.type(catInputs(page)[1], 'Studium');
  await sleep(500);
  same(page.doc.activeElement.value, 'Studium', 'Fokus und Text nach dem Neuzeichnen');
  page.doc.activeElement.blur();
  await page.until(() => page.$$('#catList .cat-item .label').some((x) => x.textContent === 'Studium'), 'zweite gespeichert');
  same(catInputs(page).map((x) => x.value), ['Beruf', 'Studium', 'Privat'], 'Kategorien');
});

// ------------------------------------------------------------ Dialoge

test('Update: speichert vorher und lässt sich danach nicht scheinbar abbrechen', { update: { version: '9.9.9' } }, async (page, backend) => {
  backend.delay = (key) => (key === 'update_install' ? 600 : 0);
  await page.until(() => page.dialog('confirmDialog'), 'Update-Frage', 9000);
  await page.click('#confirmOk');
  await sleep(200);
  check(page.$('#confirmCancel').disabled, '„Abbrechen“ gesperrt');
  page.key('Escape');
  await page.click('#confirmDialog');
  const cancel = new page.win.Event('cancel', { cancelable: true });
  page.$('#confirmDialog').dispatchEvent(cancel);
  check(cancel.defaultPrevented && page.dialog('confirmDialog'), 'Dialog bleibt offen');
  await page.until(() => backend.count('update_install') === 1, 'installiert');
});

test('Update schlägt fehl: Meldung im Dialog, Tastenkürzel wird neu eingerichtet', { update: { version: '9.9.9' } }, async (page, backend) => {
  // So meldet es Rust, wenn Windows den Installer blockiert
  backend.fail = (key) => (key === 'update_install' ? 'Zugriff verweigert (os error 5)' : null);
  page.win.localStorage.setItem('projektDashboard.hotkey', 'Ctrl+Alt+P');
  await page.until(() => page.dialog('confirmDialog'), 'Update-Frage', 9000);
  const before = backend.count('set_hotkey');
  await page.click('#confirmOk');
  await page.until(() => page.$('#confirmError').textContent.includes('os error 5'), 'Meldung im Dialog');
  check(page.$('#confirmError').textContent.includes('läuft unverändert weiter'), 'Hinweis auf die bisherige Version');
  await page.until(() => backend.count('set_hotkey') === before + 1, 'Kürzel und Symbol neu eingerichtet');
  check(!page.$('#confirmCancel').disabled && !page.$('#confirmOk').disabled, 'Knöpfe wieder frei');
});

test('Einstellungen: nach Updates suchen', async (page, backend) => {
  await page.click('#openSettings');
  check(page.$('#updateVersion').textContent.includes('1.2.3'), 'installierte Version');
  await page.click('#updateSearch');
  await page.until(() => page.$('#updateStatus').textContent.includes('neuesten Stand'), 'nichts Neues');
  backend.fail = (key) => (key === 'update_check' ? 'offline' : null);
  await page.click('#updateSearch');
  await page.until(() => page.$('#updateStatus').textContent.includes('nicht geklappt'), 'Fehler gemeldet');
  check(!page.$('#updateSearch').disabled, 'Knopf wieder frei');
  backend.fail = () => null;
  backend.update = { version: '9.9.9' };
  await page.click('#updateSearch');
  await page.until(() => page.dialog('confirmDialog'), 'Update-Frage sofort, trotz offener Einstellungen');
  check(page.$('#confirmText').textContent.includes('9.9.9'), 'neue Version');
  // Abgelehnt: noch einmal suchen fragt wieder
  await page.click('#confirmCancel');
  await page.click('#updateSearch');
  await page.until(() => page.dialog('confirmDialog'), 'fragt erneut');
  await page.click('#confirmOk');
  await page.until(() => backend.count('update_install') === 1, 'installiert');
});

test('Update startet nicht, solange etwas ungespeichert ist', { update: { version: '9.9.9' } }, async (page, backend) => {
  backend.fail = (key) => (key === SAVE ? fault('internal') : null);
  await page.open('Haushaltsbuch');
  page.type('#notes', 'offen');
  await page.click('#panelClose');
  await page.until(() => page.dialog('confirmDialog'), 'Update-Frage', 9000);
  await page.click('#confirmOk');
  await page.until(() => page.$('#confirmError').textContent.includes('Haushaltsbuch'), 'Hinweis im Dialog');
  same(backend.count('update_install'), 0, 'nicht installiert');
  check(!page.$('#confirmCancel').disabled, '„Abbrechen“ wieder frei');
});

test('beschädigte Datendatei: Hinweis in der Ersteinrichtung', {
  change: (key, data) => (key === LIST ? { ...data, firstRun: true, brokenFile: 'dashboard.json.bak-20260101-120000' } : data),
}, async (page, backend) => {
  await page.until(() => page.dialog('welcomeDialog'), 'Ersteinrichtung');
  check(!page.$('#welcomeBroken').hidden, 'Hinweis sichtbar');
  check(page.$('#welcomeBrokenText').textContent.includes('dashboard.json.bak-20260101-120000'), 'nennt die Datei');
  await page.click('#welcomeOpenData');
  await page.until(() => backend.count('POST /api/open-data') === 1, 'Datenordner geöffnet');
});

test('Ersteinrichtung ohne beschädigte Datei: kein Hinweis', {
  change: (key, data) => (key === LIST ? { ...data, firstRun: true } : data),
}, async (page) => {
  await page.until(() => page.dialog('welcomeDialog'), 'Ersteinrichtung');
  check(page.$('#welcomeBroken').hidden, 'kein Hinweis');
});

test('neues Projekt mit altem Namen: fragt nach den alten Angaben', async (page, backend) => {
  const sent = [];
  backend.fail = (key, body) => {
    if (key !== 'POST /api/projects') return null;
    sent.push(body.oldData || null);
    return body.oldData ? null : fault('old_data', { name: body.name });
  };
  await page.click('#newProject');
  check(page.$('#newOld').hidden, 'anfangs keine Frage');
  page.type('#newName', 'Früher');
  await page.click('#newSubmit');
  await page.until(() => !page.$('#newOld').hidden, 'Frage erscheint');
  check(page.$('#newOldText').textContent.includes('Früher'), 'nennt den Namen');
  await page.click('#newOldDiscard');
  await page.until(() => page.card('Früher'), 'angelegt');
  same(sent, [null, 'discard'], 'gesendete Antworten');
});

test('Angaben ohne Ordner: zuordnen', async (page) => {
  await page.click('#openSettings');
  await page.until(() => page.$('#orphanList .orphan-name'), 'Liste');
  same(page.$('#orphanList .orphan-name').textContent, 'Blog-Entwurf', 'Eintrag');
  const assign = page.button('#orphanList', 'Zuordnen');
  check(assign.disabled, 'erst nach der Auswahl');
  const sel = page.$('#orphanList select');
  sel.value = [...sel.options].find((o) => o.textContent === 'Haushaltsbuch').value;
  sel.dispatchEvent(new page.win.Event('change', { bubbles: true }));
  await page.click(assign);
  await page.click('#confirmOk');
  await page.until(() => page.$('#orphanList .empty-row'), 'Liste leer');
  await page.click('#settingsDialog [data-close]');
  await page.open('Haushaltsbuch');
  check(page.$('#notes').value.includes('Themenliste'), 'Notizen übernommen');
});

test('Angaben ohne Ordner: löschen nach Rückfrage', async (page, backend) => {
  await page.click('#openSettings');
  await page.until(() => page.$('#orphanList .orphan-name'), 'Liste');
  await page.click(page.button('#orphanList', 'Löschen'));
  same(backend.count('POST /api/orphans/delete'), 0, 'erst fragen');
  await page.click('#confirmOk');
  await page.until(() => page.$('#orphanList .empty-row'), 'Liste leer');
});

test('ältere Backends ohne diese Liste: Abschnitt bleibt weg', {
  fail: (key) => (key === 'GET /api/orphans' ? fault('unknown_api') : null),
}, async (page, backend) => {
  await page.click('#openSettings');
  await page.until(() => backend.count('GET /api/orphans'), 'gefragt');
  await sleep(30);
  check(page.$('#orphanSection').hidden, 'Abschnitt ausgeblendet');
});

test('Kategorie „All“ ist reserviert', async (page) => {
  await page.click('#openSettings');
  page.type('#catNewName', 'All');
  await page.click('#catNewForm button[type="submit"]');
  await page.until(() => page.$('#catEditError').textContent.includes('reserviert'), 'Fehlermeldung');
});

test('Import-Rückfrage nennt den Datenordner des Programms', async (page) => {
  await page.click('#openSettings');
  const files = new page.win.DataTransfer();
  files.items.add(new page.win.File([JSON.stringify({ settings: {}, projects: {} })], 'sicherung.json'));
  page.$('#importFile').files = files.files;
  page.$('#importFile').dispatchEvent(new page.win.Event('change', { bubbles: true }));
  await page.until(() => page.dialog('confirmDialog'), 'Rückfrage');
  const text = page.$('#confirmText').textContent;
  check(text.includes('Datenordner des Programms') && !text.includes('Ordner data'), text);
});

// ------------------------------------------------------------ Tempo

test('beim Tippen werden die Karten erst nach einer Pause neu gezeichnet', async (page) => {
  await page.open('Haushaltsbuch');
  const before = page.card('Haushaltsbuch');
  page.type('#desc', 'Neue Beschreibung');
  check(before.isConnected, 'Karte beim Tippen unverändert');
  await page.until(() => page.card('Haushaltsbuch').querySelector('.card-desc').textContent === 'Neue Beschreibung', 'Karte aktualisiert', 500);
});

// ------------------------------------------------------------ Datum eines To-dos

const ymd = (page, days) => {
  const d = new page.win.Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
// Datum im Kalender anklicken, wenn nötig vorher blättern
const pick = async (page, field, value) => {
  await page.click(field.querySelector('.due-btn'));
  const day = () => page.$(`.cal-day[data-date="${value}"]`);
  for (let i = 0; i < 24 && !day(); i++) await page.click(value > ymd(page, 0) ? '.cal-next' : '.cal-prev');
  await page.click(day());
};
const todosOf = (backend) => backend.saved.at(-1).todos;

test('To-do bekommt ein Datum, die Karte zeigt es, entfernen geht auch', async (page, backend) => {
  await page.open('Wetter-App');
  const row = () => page.$$('#todoPanel .todo-item')[1];
  await pick(page, row().querySelector('.due'), ymd(page, 0));
  await page.until(() => backend.saved.length, 'gespeichert');
  same(todosOf(backend)[1], { text: 'Icons für die Nacht zeichnen', done: false, due: ymd(page, 0) }, 'gespeichertes To-do');
  same(todosOf(backend)[0].due, ymd(page, 3), 'anderes Datum unverändert');
  same(row().querySelector('.due-btn').textContent, 'heute', 'Anzeige');
  check(page.card('Wetter-App').querySelector('.todo-sum').textContent.includes('1 fällig'), 'Karte nennt Fälliges');
  await page.click(row().querySelector('.due-clear'));
  await page.until(() => backend.saved.length === 2, 'Entfernen gespeichert');
  check(!todosOf(backend)[1].due, 'Datum weg');
});

test('neue Aufgabe mit Datum; Speichern anderer Felder behält Datum', async (page, backend) => {
  await page.open('Haushaltsbuch');
  page.type('#todoPanel [data-act="todo-new"]', 'Belege sortieren');
  await pick(page, page.$('#todoPanel .todo-new .due'), ymd(page, 1));
  same(page.doc.activeElement.dataset.act, 'todo-new', 'weiter im Textfeld');
  same(page.$('#todoPanel [data-act="todo-new"]').value, 'Belege sortieren', 'Text bleibt beim Wählen');
  page.$('#todoPanel .todo-new').requestSubmit();
  await page.until(() => backend.saved.length, 'gespeichert');
  same(todosOf(backend), [{ text: 'Belege sortieren', done: false, due: ymd(page, 1) }], 'To-do mit Datum');
  check(page.$('#todoPanel .todo-new .due').classList.contains('is-empty'), 'Datum für die nächste Aufgabe wieder leer');
  page.type('#notes', 'x');
  await page.until(() => backend.saved.length === 2, 'Notiz gespeichert');
  same(todosOf(backend)[0].due, ymd(page, 1), 'Datum noch da');
});

test('Kalender: Tasten, Monatswechsel, Esc lässt das Panel offen', async (page, backend) => {
  await page.open('Haushaltsbuch');
  page.type('#todoPanel [data-act="todo-new"]', 'A');
  await pick(page, page.$('#todoPanel .todo-new .due'), '2027-01-31');
  page.$('#todoPanel .todo-new').requestSubmit();
  await page.until(() => backend.saved.length === 1, 'angelegt');
  const btn = () => page.$('#todoPanel .todo-item .due-btn');
  const day = () => page.doc.activeElement.dataset.date;
  await page.click(btn());
  same([day(), page.$('.cal-title').textContent], ['2027-01-31', 'Januar 2027'], 'beginnt beim gewählten Tag');
  same(page.$$('.cal-week span').map((x) => x.textContent), ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'], 'Woche ab Montag');
  same([page.$('.cal-day').dataset.date, page.$$('.cal-day').length], ['2026-12-28', 42], 'erste Woche');
  page.key('PageDown');
  same([day(), page.$('.cal-title').textContent], ['2027-02-28', 'Februar 2027'], 'kürzerer Monat');
  page.key('ArrowRight');
  same(day(), '2027-03-01', 'über das Monatsende');
  page.key('End');
  same(day(), '2027-03-07', 'Ende der Woche');
  page.key('PageUp', { shiftKey: true });
  same(day(), '2026-03-07', 'ein Jahr zurück');
  page.key('Escape');
  check(!page.$('.cal') && page.$('#panel.open'), 'nur der Kalender ist zu');
  check(page.doc.activeElement === btn(), 'Fokus wieder auf dem Knopf');
  await sleep(50);
  same(backend.saved.length, 1, 'nichts gespeichert');
  await page.click(btn());
  await page.click(btn());
  check(!page.$('.cal'), 'zweiter Klick auf den Knopf schließt');
  await page.click(btn());
  await page.click('#panel h3');
  check(!page.$('.cal'), 'Klick daneben schließt');
  await page.click(btn());
  await page.click('.cal-clear');
  await page.until(() => backend.saved.length === 2, 'Entfernen gespeichert');
  check(!todosOf(backend)[0].due, 'Datum weg');
});

test('Deadline im Kalender wählen und entfernen', async (page, backend) => {
  await page.open('Haushaltsbuch');
  const btn = page.$('#deadline');
  check(btn.classList.contains('is-empty') && page.$('#deadlineClear').hidden, 'anfangs ohne Deadline');
  await page.click(btn);
  // Das Panel fährt noch herein; danach steht der Kalender am Knopf
  await page.until(() => {
    const [b, r] = [btn.getBoundingClientRect(), page.$('.cal').getBoundingClientRect()];
    return r.right <= page.win.innerWidth && b.right <= page.win.innerWidth && Math.abs(r.left - b.left) < 1;
  }, 'Kalender am Knopf, im Panel');
  await page.click(page.$$('.cal-quick')[1]);
  await page.until(() => backend.saved.length, 'gespeichert');
  same(backend.saved.at(-1).deadline, ymd(page, 1), 'Deadline');
  same(page.$('#deadlineHint').textContent, 'morgen', 'Hinweis');
  const [y, m, d] = ymd(page, 1).split('-');
  same(btn.textContent, `${d}.${m}.${y}`, 'Knopf zeigt das Datum');
  check(page.card('Haushaltsbuch').querySelector('.deadline').textContent.includes('morgen'), 'Karte zeigt die Deadline');
  await page.click(btn);
  page.key('Escape');
  check(!page.$('.cal') && page.$('#panel.open'), 'Esc schließt nur den Kalender');
  await page.click('#deadlineClear');
  await page.until(() => backend.saved.length === 2, 'Entfernen gespeichert');
  same(backend.saved.at(-1).deadline, null, 'Deadline weg');
  check(page.doc.activeElement === btn, 'Fokus auf dem Datumsknopf');
});

test('Kalender liegt im Fenster und übersteht das Neuzeichnen', async (page, backend) => {
  await page.click(page.card('Wetter-App').querySelector('.todo-toggle'));
  const card = () => page.card('Wetter-App');
  await page.click(card().querySelector('.todo-new .due-btn'));
  const r = page.$('.cal').getBoundingClientRect();
  check(r.left >= 0 && r.top >= 0 && r.right <= page.win.innerWidth && r.bottom <= page.win.innerHeight, 'ganz im Fenster');
  const before = card();
  const n = backend.count(LIST);
  page.win.dispatchEvent(new page.win.Event('focus'));
  page.$('#refresh').click();
  await page.until(() => backend.count(LIST) > n && card() !== before, 'neu gezeichnet');
  await page.click(page.$$('.cal-quick')[1]);
  same(card().querySelector('.todo-new .due-btn').textContent, 'morgen', 'Datum in der neuen Karte');
  same(page.doc.activeElement.dataset.act, 'todo-new', 'Fokus im Textfeld');
});

test('Datum auf der Seite „Heute“ ändern', async (page, backend) => {
  await openToday(page);
  await pick(page, page.$('.today-group.is-none .today-item .due'), ymd(page, 0));
  await page.until(() => backend.saved.length, 'gespeichert');
  same(todayTexts(page, 'today').length, 2, 'steht jetzt unter „Heute“');
  same(backend.calls.filter((c) => c === 'POST /api/open').length, 0, 'nichts geöffnet');
  same(page.toasts(), [], 'keine Meldung');
});

// ------------------------------------------------------------ Seite „Heute“

const openToday = (page) => page.click('.cat-item[data-cat="__heute"]');
const todayTexts = (page, group) => page.$$(`.today-group.is-${group} .todo-text`).map((x) => x.textContent);

test('„Heute“ sammelt offene To-dos aller Projekte nach Dringlichkeit', async (page) => {
  same(page.$('.cat-item[data-cat="__heute"] .count').textContent, '3', 'fällig: 2 To-dos und 1 Deadline');
  await openToday(page);
  same(todayTexts(page, 'overdue'), ['Steuersatz prüfen', 'Deadline des Projekts'], 'überfällig');
  same(todayTexts(page, 'today'), ['Kapitel 3 überarbeiten'], 'heute');
  same(todayTexts(page, 'soon'), ['Deadline des Projekts', 'Radar-Karte einbauen', 'Deadline des Projekts'], 'bald');
  same(todayTexts(page, 'later'), ['Literaturliste ergänzen'], 'später');
  same(todayTexts(page, 'none'), ['Messungen wiederholen', 'Icons für die Nacht zeichnen'], 'ohne Datum');
  same(page.$('#resultCount').textContent, '9 Einträge', 'Anzahl');
  check(!page.$('#grid .card'), 'keine Karten');
});

test('„Heute“: abhaken speichert, Rückgängig holt zurück', async (page, backend) => {
  await openToday(page);
  await page.click('.today-group.is-today input[type="checkbox"]');
  await page.until(() => backend.saved.length, 'gespeichert');
  same([todosOf(backend)[0].done, todosOf(backend)[0].due], [true, ymd(page, 0)], 'erledigt, Datum bleibt');
  same(todayTexts(page, 'today'), [], 'Zeile weg');
  same(page.doc.activeElement.type, 'checkbox', 'Fokus auf der nächsten Zeile');
  await page.click(page.$('.toast.has-action .btn'));
  await page.until(() => backend.saved.length === 2, 'zurückgeholt');
  same(todayTexts(page, 'today'), ['Kapitel 3 überarbeiten'], 'Zeile wieder da');
});

test('„Heute“: Suche, Filter, Projekt öffnen, Wahl bleibt nach dem Neuladen', async (page, backend) => {
  await openToday(page);
  page.type('#search', 'radar');
  await page.until(() => page.$$('.today-item').length === 1, 'gefiltert');
  page.type('#search', 'gibtsnicht');
  await page.until(() => !page.$('#empty').hidden, 'Hinweis');
  await page.click(page.$('#empty button'));
  same(page.$$('.today-item').length, 9, 'Zurücksetzen bleibt auf „Heute“');
  await page.click('.chip[data-status="pausiert"]');
  same(page.$$('.today-item').length, 0, 'Statusfilter gilt');
  await page.click('.chip[data-status="alle"]');
  const n = backend.count(LIST);
  await page.click('#refresh');
  await page.until(() => backend.count(LIST) > n, 'neu geladen');
  await sleep(50);
  same(page.$$('.today-item').length, 9, 'noch auf „Heute“');
  await page.click(page.$('.today-group.is-today .today-project'));
  await page.until(() => page.$('#panel.open'), 'Panel offen');
  same(page.$('#panelTitle').textContent, 'Bachelorarbeit', 'richtiges Projekt');
});

// ------------------------------------------------------------ Anpinnen

const names = (page) => page.$$('#grid .card-title').map((x) => x.textContent);

test('angepinnte Projekte stehen immer vorne', async (page, backend) => {
  same(names(page)[0], 'Bachelorarbeit', 'angepinnt in der Demo');
  await page.click(page.card('Rezeptsammlung').querySelector('.card-pin'));
  await page.until(() => backend.saved.length, 'gespeichert');
  same([backend.saved[0].pinned, Object.keys(backend.saved[0]).length], [true, 2], 'nur diese Angabe');
  same(names(page).slice(0, 2), ['Bachelorarbeit', 'Rezeptsammlung'], 'beide vorne');
  check(!page.$('#panel.open'), 'Klick öffnet das Projekt nicht');
  await page.open('Rezeptsammlung');
  page.type('#notes', 'neu');
  await page.until(() => backend.saved.length === 2, 'Notiz gespeichert');
  same(backend.saved[1].pinned, true, 'bleibt beim Bearbeiten angepinnt');
  await page.click('#panelClose');
  await page.click(page.card('Bachelorarbeit').querySelector('.card-pin'));
  same(names(page)[0], 'Rezeptsammlung', 'gelöst');
});

// ------------------------------------------------------------ Schnellöffner

const OPEN = 'POST /api/open';
const ctrl = (page, key, more = {}) => page.doc.activeElement.dispatchEvent(
  new page.win.KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true, ...more }));
const quickNames = (page) => page.$$('.quick-name').map((x) => x.textContent);
// Öffnen klappt in der Demo nicht; hier zählt nur, was die Oberfläche verlangt
const opened = (backend) => {
  const list = [];
  backend.send = (key, body) => { if (key === OPEN) list.push(body); return body; };
  return list;
};

test('Strg+P öffnet den Schnellöffner: tippen, Pfeile, Enter', async (page, backend) => {
  const list = opened(backend);
  ctrl(page, 'p');
  check(page.dialog('quickDialog'), 'offen');
  same(quickNames(page)[0], 'Bachelorarbeit', 'Angepinntes zuerst');
  check(!quickNames(page).includes('Musik-Projekt'), 'fehlende Ordner nicht dabei');
  page.type('#quickInput', 'kuche');
  same(quickNames(page), [], 'kein Treffer');
  check(!page.$('#quickEmpty').hidden, 'Hinweis');
  page.type('#quickInput', 'wett');
  same(quickNames(page)[0], 'Wetter-App', 'Treffer im Namen zuerst');
  page.key('Enter');
  await page.until(() => list.length, 'geöffnet');
  same([list[0].target, list[0].id.endsWith('Wetter-App')], ['vscode', true], 'VS Code');
  check(!page.dialog('quickDialog'), 'Dialog zu');
  ctrl(page, 'p');
  const second = quickNames(page)[1];
  page.key('ArrowDown');
  ctrl(page, 'Enter');
  await page.until(() => list.length === 2, 'geöffnet');
  same([list[1].target, list[1].id.endsWith(second)], ['folder', true], 'Ordner des zweiten Eintrags');
  ctrl(page, 'p');
  ctrl(page, 'Enter', { ctrlKey: false, shiftKey: true });
  await page.until(() => page.$('#panel.open'), 'Details');
});

test('Tastenkürzel von überall: verstecktes Fenster verschwindet nach dem Öffnen wieder', async (page, backend) => {
  const show = (hidden) => backend.listeners['projectdeck://quick-open']({ payload: { hidden } });
  show(true);
  check(page.dialog('quickDialog'), 'offen');
  page.$('#quickDialog').close();
  await page.until(() => backend.count('hide_window') === 1, 'nach Abbrechen versteckt');
  show(false);
  page.$('#quickDialog').close();
  await sleep(50);
  same(backend.count('hide_window'), 1, 'sichtbares Fenster bleibt');
  show(true);
  ctrl(page, 'Enter', { ctrlKey: false, shiftKey: true });
  await page.until(() => page.$('#panel.open'), 'Details');
  await sleep(50);
  same(backend.count('hide_window'), 1, 'für Details bleibt es offen');
  show(true);
  page.key('Enter');
  await page.until(() => page.toasts().length, 'Fehlermeldung (Demo kann nichts öffnen)');
  same(backend.count('hide_window'), 1, 'bei einem Fehler bleibt es offen');
});

test('Tastenkürzel einschalten, belegtes ablehnen, ausschalten', async (page, backend) => {
  const asked = [];
  backend.fail = (key, body, args) => {
    if (key !== 'set_hotkey') return null;
    asked.push(args.shortcut);
    return args.shortcut === 'Ctrl+Alt+O' ? 'belegt' : null;
  };
  const pickKey = (v) => { page.$('#hotkeySelect').value = v; page.$('#hotkeySelect').dispatchEvent(new page.win.Event('change')); };
  await page.click('#openSettings');
  same([page.$('#hotkeySelect').value, page.$('#quitApp').hidden], ['', true], 'am Anfang aus');
  pickKey('Ctrl+Alt+P');
  await page.until(() => !page.$('#quitApp').hidden, 'an');
  same(page.win.localStorage.getItem('projektDashboard.hotkey'), 'Ctrl+Alt+P', 'gemerkt');
  pickKey('Ctrl+Alt+O');
  await page.until(() => page.$('#hotkeyError').textContent.includes('Alt+O'), 'Meldung');
  same(page.$('#hotkeySelect').value, 'Ctrl+Alt+P', 'das alte gilt weiter');
  pickKey('');
  await page.until(() => page.$('#quitApp').hidden, 'aus');
  same(asked, ['Ctrl+Alt+P', 'Ctrl+Alt+O', null], 'Aufrufe');
});

test('Tastenkürzel auf dem Mac: Tasten stehen mit Namen da', { platform: 'MacIntel' }, async (page) => {
  await page.click('#openSettings');
  same(page.$$('#hotkeySelect option').map((x) => x.textContent),
    ['Aus', 'control ⌃ + option ⌥ + P', 'control ⌃ + option ⌥ + O', 'control ⌃ + option ⌥ + Leertaste', 'control ⌃ + shift ⇧ + Leertaste'], 'Auswahl');
});
