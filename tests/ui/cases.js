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
