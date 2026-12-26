# Entwicklung: Zusammenhänge und Hintergründe

Ergänzt [README](../README.md) (Bauen, Tests) und [API.md](API.md) (Schnittstelle). Hier steht, was sich aus dem Code
nur mühsam ergibt.

## Wie die Teile zusammenspielen

- `web/app.js` ist nur der Einstieg, der Rest liegt nach Themen in `web/js/`. Die Module importieren sich auch
  gegenseitig. Das geht, solange auf oberster Ebene nichts aus einem anderen Modul aufgerufen wird, außer aus
  `constants.js`, `i18n.js` und `state.js`. Ein `let` ändert nur das Modul, dem es gehört.
- Jedes Modul mit Ereignissen hat eine Funktion `bind…()`, die `app.js` beim Start aufruft.
- `web/js/api.js` kennt drei Gegenstellen und wählt beim Start: die App (`window.__TAURI__` → Befehl `api`), den
  Demo-Modus (`web/demo.js`) oder einen lokalen Server über `fetch` (`legacy/server.ps1`, `api-server`).
- `app/core` enthält alle Endpunkte und kennt Tauri nicht; Dialoge kommen über den Trait `Dialogs`. `app/src-tauri`
  ergänzt nur Fenster, Dialoge, Updates, Tastenkürzel und das Schließen.
- Verhalten der Endpunkte ist mehrfach vorhanden: `app/core`, `legacy/server.ps1` und vereinfacht in `web/demo.js`
  (Grundlage der Oberflächentests). `tests/demo-test.mjs` vergleicht die Demo mit der Referenz der Schnittstelle.
- Die Felder aus `PUT /api/project` prüft `app/core/src/input.rs`, je Feld eine Funktion.

## Speichern in der Oberfläche

- Jede Änderung läuft über `enqueue()`, eine nach der anderen. Darin nicht auf `load()` oder ein weiteres `enqueue()`
  warten: Das blockiert sich gegenseitig.
- Was noch nicht gespeichert ist, steht in `state.unsaved` und wird nach einem Fehler mit wachsendem Abstand erneut
  versucht. Wer an `enqueue(saveNow)` vorbei speichert, muss überholte Einträge dort selbst entfernen (siehe
  `saveStart`), sonst überschreibt der alte Wert später den neuen.
- Neuzeichnen wartet, solange die Maustaste gedrückt ist (`postponed`). Sonst verschwindet der Knopf vor dem Klick.

## Fenster schließen

Beim Schließen endet der Prozess, bevor `pagehide` etwas speichern könnte. Deshalb hält Rust das Fenster offen:

1. Die Oberfläche meldet sich beim Start mit `close_guard` an.
2. Beim Schließen schickt Rust `projectdeck://close-requested`; die Oberfläche antwortet sofort mit `close_ack`.
3. Steht der Cursor in einem Textfeld, wartet sie, bis 0,1 s nichts mehr getippt wurde (`typingDone`): Die Nachricht kann
   Tasten überholen. Dann speichert sie alles, auch was währenddessen noch dazukommt (`saveAll`), und ruft `close_ready`
   auf; bei Fehlern fragt sie vorher nach.
4. Kommt binnen 3 Sekunden kein `close_ack`, schließt Rust das Fenster selbst.

Mit eingeschaltetem Tastenkürzel wird das Fenster nur versteckt; beendet wird über das Symbol, ⌘Q oder die
Einstellungen. Unter macOS lassen sich „Beenden“ im Dock und das Abmelden nicht abfangen.

## Daten

- Angaben hängen am Ordnerpfad, dazu kommt `folderId` (Kennung im Dateisystem) für umbenannte Ordner
  (`app/core/src/folders.rs`).
- Ein Lesefehler darf nie wie „keine Daten“ behandelt werden, sonst überschreibt das nächste Speichern alles
  (`read_model` in `app/core/src/lib.rs`).
- Die Schlüssel `projektDashboard.*` im localStorage tragen absichtlich noch den alten Namen.

## Neuer Fehlercode

Fünf Stellen: `ApiError` in `app/core`, `err.<code>` in `web/i18n/de.js` und `web/i18n/en.js`, Tabelle in `docs/API.md`
und `web/demo.js`, falls die Demo den Fall kennen kann.

## Tests, die nur in der CI laufen

- Papierkorb (`app/core/tests/api.rs`, mit `#[ignore]`): legt einen Ordner in den echten Papierkorb und holt ihn zurück.
- Updater (`tests/e2e/update.mjs`, Linux): ein echtes AppImage aktualisiert sich von einem lokalen Server.
- Das fertige Programm (`tests/e2e/e2e.mjs`): löscht den echten Datenordner.
- Signatur und Fenster unter macOS (`tests/macos-app.sh`, `tests/macos-signatur.sh`).

Reine Doku-Änderungen starten keinen Lauf, `e2e.yml` nur Änderungen an `app/`, `web/` und `tests/e2e/`.

## Release

1. Version gleich setzen in `app/Cargo.toml`, `app/package.json`, `app/src-tauri/tauri.conf.json` und den Lock-Dateien.
2. Ein Tag `v<Version>` startet `release.yml`; der Lauf bricht ab, wenn Tag und Version nicht passen.
3. Ergebnis ist ein Entwurf. Installer, Signaturen und `latest.json` prüfen, dann veröffentlichen.

Fremde Actions sind auf feste Commits gesetzt, weil im Release-Lauf der Schlüssel für die Update-Signatur liegt.

### Mac-Zertifikat

Das Mac-Programm wird mit einem selbst erstellten Zertifikat signiert, bei jeder Version mit demselben. Daran soll macOS
es nach einem Update wiedererkennen und die Erlaubnis für die Ordner behalten; ohne Zertifikat (ad hoc) gilt jede Version
als neues Programm. Die Warnung beim ersten Öffnen bleibt, die verschwindet nur mit einem Zertifikat von Apple.

- Das Zertifikat (`.p12`) liegt als Base64 im Secret `MACOS_CERTIFICATE`, sein Fingerabdruck in `release.yml`. Fehlt es oder
  passt es nicht, brechen die Mac-Builds ab.
- Nie ersetzen und außerhalb von GitHub sichern: Mit einem neuen fragt macOS alle Nutzer wieder nach dem Zugriff.
- `ci.yml` erstellt bei jedem Lauf ein eigenes zum Testen (`tests/macos-signatur.sh`), braucht also kein Secret.
