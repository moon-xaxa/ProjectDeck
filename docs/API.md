# API von ProjectDeck

Das Fenster spricht nur über diese Schnittstelle mit dem Rechner. In der App beantwortet sie das
Rust-Backend ([`app/core`](../app/core)): Das Fenster ruft den Tauri-Befehl `api(method, path, body)` auf,
statt eine HTTP-Anfrage zu schicken. Die ältere, reine Windows-Version
([`legacy/server.ps1`](../legacy/server.ps1), PowerShell-Server unter `http://localhost:8765`) beantwortet
dieselben Anfragen über HTTP und dient als Referenz für die Tests (unten).

In der App entfallen die HTTP-Regeln (Content-Type, Herkunft, Größe, Heartbeat); Fehler kommen als
abgelehnter `invoke` mit demselben Objekt `{ error, code, params }` zurück.

## Grundregeln

- Alle Pfade beginnen mit `/api/`. Anfragen und Antworten sind JSON (UTF-8).
- `POST` und `PUT` brauchen `Content-Type: application/json`, sonst `415 content_type`.
- Anfragen mit fremdem `Origin`-Header werden abgelehnt (`403 forbidden_origin`): Webseiten im
  Browser können das Dashboard so nicht fernsteuern.
- Größe: höchstens 1 MB pro Anfrage, beim Import 15 MB (`413 body_too_large`).
- Ein Projekt wird über seinen vollständigen Ordnerpfad angesprochen (`id`, z. B. `D:\Projekte\Wetter-App`).
  Groß-/Kleinschreibung ist egal.
- Nur `legacy/server.ps1`: Der Server beendet sich, wenn 20 Sekunden lang kein `POST /api/heartbeat`
  kommt (beim Start 60 Sekunden Schonfrist). Der Testserver `api-server` beantwortet den Heartbeat nur.

### Fehler

Jeder Fehler hat einen HTTP-Status und diesen Aufbau:

```json
{ "error": "Deutscher Text für Menschen", "code": "folder_not_found", "params": { "path": "D:\\Projekte\\X" } }
```

Das Fenster zeigt `error` nicht direkt an, sondern übersetzt `code` mit den Werten aus `params`
(Texte in `web/i18n/de.js` und `en.js` unter `err.<code>`). `params` fehlt, wenn es keine Werte gibt.
Alle Codes stehen in der [Tabelle am Ende](#fehlercodes).

## Datentypen

### Projekt

| Feld | Typ | Bedeutung |
|---|---|---|
| `id`, `path` | Text | vollständiger Ordnerpfad (beide gleich) |
| `name` | Text | Ordnername |
| `source` | `scan` \| `manual` | aus einem Scan-Ordner oder einzeln hinzugefügt |
| `missing` | bool | Ordner nicht gefunden (nur bei `manual`, z. B. USB-Stick abgezogen) |
| `hidden` | bool | ausgeblendet |
| `isDashboard` | bool | der Ordner des Dashboards selbst (kann sich nicht löschen); in der App immer `false` |
| `category` | Text \| null | Name einer Kategorie |
| `description` | Text | Kurzbeschreibung, höchstens 200 Zeichen, einzeilig |
| `status` | `idee` \| `aktiv` \| `pausiert` \| `fertig` | |
| `priority` | `hoch` \| `mittel` \| `niedrig` | |
| `deadline` | Text \| null | `JJJJ-MM-TT` |
| `notes` | Text | Notizen, höchstens 20 000 Zeichen |
| `links` | Liste | `{ title, url }`, höchstens 30; `title` höchstens 200 Zeichen; `url` mit `http://`, `https://` oder `file:` |
| `todos` | Liste | `{ text, done, due? }` in gespeicherter Reihenfolge, höchstens 200; `text` 1–300 Zeichen ohne Zeilenumbruch, `done` true/false, `due` `JJJJ-MM-TT` (fehlt ohne Datum) |
| `pinned` | bool | angepinnt: steht in der Übersicht vorne |
| `start` | Objekt \| null | Startziel: `{ type: "file", value: "start.bat" }` (relativ zum Projektordner) oder `{ type: "url", value: "http://localhost:3000" }` |
| `startExists` | bool | Startdatei vorhanden bzw. Webadresse gesetzt |
| `lastModified` | Text \| null | Zeit der zuletzt geänderten Datei (UTC, ISO 8601) |
| `lastModifiedFile` | Text \| null | diese Datei, relativ zum Projektordner; `null` bei leerem Ordner |
| `lastModifiedPartial` | bool | Suche abgebrochen (über 20 000 Einträge oder 1,5 s); Wert ist dann eine Untergrenze |
| `lastModifiedPending` | bool | nur bei `quick=1`: Wert noch nicht ermittelt |

Bei „Zuletzt geändert“ werden Ordner wie `.git`, `node_modules`, `.venv`, `dist`, `build`, `target`
übersprungen. Ordner, die mit einem Punkt beginnen oder versteckt sind, erscheinen nicht als Projekt.

### Einstellungen

```json
{
  "scanRoots": ["D:\\Projekte"],
  "manualPaths": ["E:\\USB-Stick\\Musik"],
  "hiddenPaths": [],
  "categories": [{ "name": "Uni", "color": "#8fa6c9" }],
  "palette": ["#e0a84f", "#e07b5a", "#d58aa0", "#b48ec9", "#8fa6c9", "#7fb3a3", "#a8b86a", "#c9a27e"],
  "defaultScanRoot": "D:\\Projekte"
}
```

Kategoriefarben müssen aus `palette` stammen, Kategorienamen sind 1–40 Zeichen lang. Grenzen:
50 Kategorien, 30 Scan-Ordner, 500 einzeln hinzugefügte Projekte.

## Endpunkte

### Allgemein

| Anfrage | Body | Antwort |
|---|---|---|
| `GET /api/ping` | – | `{ "app": "projectdeck" }` |
| `POST /api/heartbeat` | `{}` | `{ "ok": true }` |

### Projekte lesen

`GET /api/projects`

| Parameter | Wirkung |
|---|---|
| `hidden=1` | ausgeblendete Projekte mitliefern |
| `refresh=1` | „Zuletzt geändert“ neu ermitteln statt aus dem Zwischenspeicher (60 s) |
| `quick=1` | „Zuletzt geändert“ nur aus dem Zwischenspeicher; fehlende Werte haben `lastModifiedPending: true` |

Antwort:

```json
{
  "projects": [ /* Projekte */ ],
  "warnings": ["Scan-Ordner nicht erreichbar: E:\\Projekte"],
  "warningItems": [{ "code": "scan_root_unreachable", "path": "E:\\Projekte" }],
  "hiddenCount": 1,
  "firstRun": false,
  "settings": { /* Einstellungen */ }
}
```

`warningItems` ist die übersetzbare Form von `warnings` (Codes: `scan_root_unreachable`,
`scan_root_unreadable`; Texte unter `warn.<code>`). `firstRun` ist `true`, solange noch nichts
gespeichert wurde; dann zeigt das Fenster die Ersteinrichtung.

Zwei Felder gibt es nur, wenn etwas zu melden ist: `brokenFile` (Text, nur mit `firstRun`) nennt die beiseitegelegte
beschädigte Datei; `moved` (Liste aus `{ from, to }`, nur Rust-Backend) nennt Ordner, die seit dem Programmstart
als umbenannt erkannt wurden.

### Projekte ändern

| Anfrage | Body | Antwort |
|---|---|---|
| `PUT /api/project` | `{ id, …Felder }`: nur die mitgeschickten Felder ändern sich (`category`, `description`, `status`, `priority`, `deadline`, `notes`, `links`, `todos`, `pinned`, `start`) | `200` Projekt |
| `POST /api/projects` | `{ name, root?, oldData? }`: neuen Ordner im Scan-Ordner `root` anlegen (sonst im ersten) | `201` Projekt |
| `POST /api/project/hide` | `{ id, hidden: true \| false }` | `200` Projekt |
| `POST /api/project/delete` | `{ id }`: Ordner in den Papierkorb (nur `scan`-Projekte) | `{ ok, id }` |
| `POST /api/manual` | `{ path, category?, description? }`: vorhandenen Ordner als Projekt aufnehmen | `201` Projekt |
| `POST /api/manual/remove` | `{ id }`: aus dem Dashboard nehmen, Ordner bleibt | `{ ok, id }` |
| `POST /api/manual/relocate` | `{ id, path }`: neuer Pfad, Angaben bleiben erhalten | `200` Projekt |

`deadline: ""` gilt wie `null`. Beim Startziel darf `value` ein absoluter Pfad sein, wenn er im
Projektordner liegt; gespeichert wird er relativ. Unter macOS darf das Startziel auch ein App-Paket (`.app`) sein.

Gibt es beim Anlegen noch Angaben von einem früheren Ordner mit demselben Pfad, kommt `409 old_data`. Mit
`oldData: "keep"` übernimmt das Projekt sie, mit `"discard"` werden sie gelöscht.

Nicht löschbar (`403 delete_protected`) sind Systemordner, der Benutzerordner, die persönlichen Ordner direkt darin
(Dokumente, Desktop, Downloads, AppData, OneDrive …) und Ordner, in denen ein Scan-Ordner oder der Datenordner liegt.

Löschen prüft unter Windows vorher, ob das Laufwerk einen Papierkorb hat und der Ordner hineinpasst
(sonst `409 recycle_off` bzw. `recycle_too_big`; USB-Sticks und Netzlaufwerke haben keinen), und auf allen
Systemen, ob Dateien darin geöffnet sind (`409 folder_in_use`).

### Angaben ohne Ordner

Nur Rust-Backend. Angaben hängen am Pfad des Ordners. Zusätzlich merkt sich jedes Projekt die Kennung seines Ordners
im Dateisystem (`folderId`: Nummer plus Erstelldatum; NTFS, APFS, ext4 usw., nicht FAT/exFAT und Netzlaufwerke).
Verschwindet ein Ordner und taucht dieselbe Kennung bei einem Projekt ohne eigene Angaben in einem Scan-Ordner auf,
ziehen die Angaben beim nächsten `GET /api/projects` um. Was übrig bleibt, listen diese Endpunkte:

| Anfrage | Body | Antwort |
|---|---|---|
| `GET /api/orphans` | – | `{ orphans: [{ path, name, parentExists, description, hasNotes, todos, links }] }` (`todos`, `links`: Anzahl) |
| `POST /api/orphans/assign` | `{ from, to }`: Angaben zu `from` dem Projekt `to` geben | `200` Projekt |
| `POST /api/orphans/delete` | `{ path }`: Angaben endgültig löschen | `{ ok, path }` |

`parentExists: false` heißt, dass schon der übergeordnete Ordner fehlt (z. B. Laufwerk nicht angeschlossen).
Hat das Zielprojekt schon Angaben, werden Notizen, To-dos und Links zusammengeführt; bei den übrigen Feldern gilt der
Wert des Zielprojekts, sofern es einen eigenen hat.

### Einstellungen ändern

| Anfrage | Body | Antwort |
|---|---|---|
| `PUT /api/settings/scanroots` | `{ scanRoots: [Pfad, …] }`: vollständige neue Liste | `{ settings }` |
| `PUT /api/settings/categories` | `{ categories: [{ name, color, from? }] }`: vollständige neue Liste; `from` = bisheriger Name beim Umbenennen | `{ settings, changedProjects }` |

Kategorien, die in der neuen Liste fehlen, werden gelöscht; ihre Projekte haben danach keine Kategorie.
Die Namen „Alle“, „Ohne Kategorie“, „All“ und „No category“ sind reserviert.

Nicht erlaubt als Scan-Ordner oder Projekt sind ganze Laufwerke (`path_is_drive`), Systemordner (`path_system`) und
Ordner, deren Unterordner ganze Benutzerordner, Laufwerke oder Programme sind, z. B. `C:\Users`, `/Users`, `/home`
(`path_too_wide`). Ein Ordner darin, auch der eigene Benutzerordner, ist erlaubt.

### Öffnen und Auswählen

| Anfrage | Body | Antwort |
|---|---|---|
| `POST /api/open` | `{ id, target }` mit `target` = `folder`, `vscode`, `start` oder `link` (dann zusätzlich `url`) | `{ ok }` |
| `GET /api/start-candidates?id=…` | – | `{ candidates: ["start.bat", "scripts\\run.ps1"] }` |
| `POST /api/pick-folder` | `{ initial? }` | `{ path }`, `null` bei Abbruch |
| `POST /api/export-file` | `{ name }` | nur Rust-Backend: Sicherung über „Speichern unter“ ablegen; `{ path }`, `null` bei Abbruch |
| `POST /api/open-data` | `{}` | nur Rust-Backend: Datenordner im Dateimanager öffnen; `{ ok }` |

`open` führt nur aus, was im Projekt gespeichert ist: das Startziel bzw. einen gespeicherten Link,
nie einen Pfad oder eine Adresse aus der Anfrage. Startkandidaten werden im Projektordner und in
`scripts` und `bin` gesucht (höchstens 20): unter Windows `*.bat`, `*.cmd`, `*.ps1`, `*.lnk`, `*.exe`,
unter macOS `*.command`, `*.sh`, `*.app`, unter Linux `*.sh`, `*.desktop` und ausführbare Dateien,
überall außerdem `index.html`.
Unter Windows starten `.ps1`-Skripte mit dem Projektordner als Arbeitsordner, `.bat`, `.cmd`, `.exe` und andere
Dateien mit dem Ordner, in dem sie liegen (wie beim Doppelklick im Explorer).
`pick-folder` öffnet den Ordner-Dialog des Systems und wartet, bis er geschlossen ist.

### Sichern und Wiederherstellen

| Anfrage | Body | Antwort |
|---|---|---|
| `GET /api/export` | – | `{ app: "projectdeck", exportedAt, data }`, `data` = Inhalt von `dashboard.json` |
| `POST /api/import` | eine Export-Datei oder der Inhalt einer `dashboard.json` | `{ ok, projects, backup }` |

Der Import ersetzt alle Daten. Vorher wird die bisherige Datei als
`dashboard.json.vor-import-<Zeit>` im selben Ordner gesichert (`backup` nennt den Namen; die letzten fünf bleiben).
Als `app` gilt auch `"projekt-dashboard"` (Sicherungen von vor der Umbenennung).
Unbekannte Felder und ungültige Einträge fallen weg. Eine Datei aus einer neueren Version
(`data.version` größer als 2) wird abgelehnt (`import_too_new`), ebenso eine Sicherung, deren Pfade alle zu einem
anderen Betriebssystem gehören (`import_other_system`), und eine mit mehr Angaben, als `PUT /api/project` annimmt
(`import_limits`). Dabei ändert sich nichts.

## Gespeicherte Daten

`dashboard.json` im Datenordner der App (unter Windows `%APPDATA%\io.github.moon-xaxa.projectdeck\`,
weitere Systeme im [README](../README.md#your-data)), bei `legacy/server.ps1` in `data\`:

```json
{
  "version": 2,
  "settings": { "scanRoots": [], "manualPaths": [], "hiddenPaths": [], "categories": [] },
  "projects": {
    "D:\\Projekte\\Wetter-App": { "status": "aktiv", "priority": "hoch", "deadline": "2027-01-31",
      "category": "Privat", "description": "", "notes": "", "links": [], "todos": [], "pinned": false, "start": null,
      "updatedAt": "…", "folderId": "…" }
  }
}
```

`folderId` schreibt nur das Rust-Backend (siehe [Angaben ohne Ordner](#angaben-ohne-ordner)).

Ist die Datei kaputt, wird sie als `dashboard.json.bak-<Zeit>` beiseitegelegt und das Dashboard
startet leer (mit Ersteinrichtung). Lässt sie sich nur gerade nicht lesen (z. B. gesperrt), kommt nach einer halben
Sekunde `500 data_unreadable`, und nichts wird überschrieben.

Vor dem ersten Speichern eines Tages wird der bisherige Stand als `dashboard.auto-<Tag>.json` kopiert (die letzten sieben
bleiben). Diese Dateien lassen sich importieren.

## Referenztests

```
node tests/api-test.mjs            # vergleicht mit tests/golden/api.json
node tests/api-test.mjs --update   # schreibt die Referenz neu (nach gewollten Änderungen)
node tests/api-test.mjs --rust     # dieselben Fälle gegen das Rust-Backend (Testserver api-server)
```

Für `--rust` vorher den Testserver bauen: `cd app && cargo build -p projectdeck-core --features dev-server --bin api-server`.
Er beantwortet die Anfragen über HTTP wie `legacy/server.ps1` (mit Content-Type-, Herkunfts- und
Größenprüfung, aber ohne Selbstbeenden) und zeigt keine Dialoge (`pick-folder` und `export-file` liefern `null`).

Das Skript läuft nur unter Windows (die Referenz enthält Windows-Pfade). Es legt Testordner im
Temp-Verzeichnis an, startet `legacy/server.ps1` bzw. den Testserver auf Port 8798 mit eigenem
Datenordner und spielt alle Fälle der Reihe nach durch. Pfade und Zeiten werden in den Antworten
durch Platzhalter (`<TMP>`, `<ZEIT>`) ersetzt, damit die Referenz auf jedem Rechner gleich ist.
Nicht abgedeckt sind Abläufe, die Fenster öffnen oder Dateien löschen: `pick-folder`, erfolgreiches
`open` und erfolgreiches Löschen.

Was nur das Rust-Backend kann (umbenannte Ordner, Angaben ohne Ordner) und die Abläufe auf macOS und Linux prüfen
die Rust-Tests in [`app/core/tests/api.rs`](../app/core/tests/api.rs).

Das Rust-Backend muss dieselbe Referenz bestehen. Die Referenz schreibt nur der PowerShell-Server
(`--update` geht nicht zusammen mit `--rust`).

## Fehlercodes

Text = deutsche Übersetzung im Fenster; `{name}` steht für einen Wert aus `params`.

| Code | Status | `params` | Text |
|---|---|---|---|
| `already_in_dashboard` | 409 | `via`, `hidden` | Dieser Ordner ist schon im Dashboard. `via`: `scan` oder `manual`; `hidden`: ob er ausgeblendet ist. |
| `body_too_large` | 413 | – | Die Anfrage ist zu groß. |
| `categories_max` | 400 | `max` | Höchstens {max} Kategorien. |
| `categories_not_list` | 400 | – | Ungültige Anfrage (Kategorien müssen eine Liste sein). |
| `category_color_invalid` | 400 | – | Bitte eine Farbe aus der Palette wählen. |
| `category_exists` | 409 | `name` | Die Kategorie »{name}« gibt es schon. |
| `category_name_length` | 400 | `max` | Kategorienamen müssen 1 bis {max} Zeichen lang sein. |
| `category_name_not_text` | 400 | – | Der Kategoriename muss Text sein. |
| `category_needs_fields` | 400 | – | Jede Kategorie braucht Name und Farbe. |
| `category_not_text` | 400 | – | Die Kategorie muss Text oder leer sein. |
| `category_reserved` | 400 | `name` | Der Name »{name}« ist reserviert. |
| `category_unknown` | 400 | `name` | Die Kategorie »{name}« gibt es nicht. |
| `content_type` | 415 | – | Ungültige Anfrage (Content-Type muss application/json sein). |
| `create_failed` | 500 | `detail` | Der Ordner konnte nicht angelegt werden: {detail} |
| `data_unreadable` | 500 | `detail` | Die Datendatei lässt sich gerade nicht lesen, vielleicht benutzt sie ein anderes Programm ({detail}). Es wurde nichts geändert. |
| `delete_failed` | 500 | `detail` | Der Ordner konnte nicht in den Papierkorb verschoben werden: {detail} |
| `delete_manual` | 403 | – | Manuell hinzugefügte Projekte werden nicht gelöscht, nur aus dem Dashboard entfernt. |
| `delete_probe_failed` | 500 | `name` | Interner Fehler: Der Ordner heißt jetzt »{name}«. Bitte im Explorer zurückbenennen. |
| `delete_protected` | 403 | – | Dieser Ordner ist geschützt: Er enthält persönliche Dateien, Systemdateien oder einen anderen Scan-Ordner. Bei Bedarf bitte selbst außerhalb von ProjectDeck löschen. |
| `delete_self` | 403 | – | Das Dashboard kann sich nicht selbst löschen. |
| `delete_still_there` | 500 | – | Der Ordner ist noch vorhanden. Bitte im Explorer prüfen. |
| `desc_not_text` | 400 | – | Die Beschreibung muss Text sein. |
| `desc_too_long` | 400 | `max` | Die Beschreibung darf höchstens {max} Zeichen lang sein. |
| `expected_object` | 400 | – | Ungültige Anfrage (JSON-Objekt erwartet). |
| `folder_exists` | 409 | `name`, `root` | Ein Ordner »{name}« existiert bereits in »{root}«. |
| `folder_gone` | 404 | – | Der Ordner existiert nicht mehr. |
| `folder_in_use` | 409 | – | Der Ordner oder eine Datei darin ist gerade geöffnet (z. B. in VS Code oder im Explorer). Bitte schließen und erneut versuchen. |
| `folder_not_found` | 404 | `path` | Der Ordner »{path}« wurde nicht gefunden. |
| `forbidden_origin` | 403 | – | Anfrage von fremder Herkunft abgelehnt. |
| `hidden_not_bool` | 400 | – | Ungültige Anfrage („hidden“ muss true oder false sein). |
| `import_invalid` | 400 | – | Die Datei enthält keine Dashboard-Daten. |
| `import_limits` | 400 | `path` | Die Angaben zu »{path}« sind zu umfangreich (höchstens 200 To-dos, 30 Links und 20.000 Zeichen Notizen). Es wurde nichts geändert. |
| `import_other_system` | 400 | – | Die Sicherung stammt von einem anderen Betriebssystem. Ihre Ordnerpfade gibt es hier nicht, deshalb wurde nichts geändert. |
| `import_too_new` | 400 | `version` | Die Datei stammt aus einer neueren Version des Dashboards (Datenformat {version}). Bitte zuerst das Dashboard aktualisieren. |
| `import_wrong_app` | 400 | – | Die Datei stammt nicht aus ProjectDeck. |
| `internal` | 500 | – | Interner Fehler. Details stehen im Protokoll (server.log im Datenordner). |
| `invalid_deadline` | 400 | – | Ungültige Deadline. |
| `invalid_json` | 400 | – | Ungültige Anfrage (kein gültiges JSON). |
| `invalid_priority` | 400 | – | Ungültige Priorität. |
| `invalid_status` | 400 | – | Ungültiger Status. |
| `link_fields_not_text` | 400 | – | Titel und URL müssen Text sein. |
| `link_invalid` | 400 | `url` | Ungültige URL »{url}«. Erlaubt sind http://, https:// und file:. |
| `link_needs_fields` | 400 | – | Jeder Link braucht Titel und URL. |
| `link_path_missing` | 404 | `path` | Pfad nicht gefunden: {path} |
| `link_title_too_long` | 400 | `max` | Link-Titel dürfen höchstens {max} Zeichen lang sein. |
| `link_unknown` | 400 | – | Dieser Link ist im Projekt nicht gespeichert. |
| `links_not_list` | 400 | – | Links müssen eine Liste sein. |
| `links_too_many` | 400 | `max` | Höchstens {max} Links pro Projekt. |
| `manual_max` | 400 | `max` | Höchstens {max} manuell hinzugefügte Projekte. |
| `method_not_allowed` | 405 | – | Diese Anfrageart ist nicht erlaubt. |
| `name_chars` | 400 | – | Diese Zeichen sind nicht erlaubt: < > : " / \ \| ? * (Windows; macOS: `/` und `:`, Linux: `/`) |
| `name_dot` | 400 | – | Der Name darf nicht mit einem Punkt beginnen (solche Ordner werden ausgeblendet). |
| `name_empty` | 400 | – | Bitte einen Projektnamen eingeben. |
| `name_end` | 400 | – | Der Name darf nicht mit Punkt oder Leerzeichen enden. (nur Windows) |
| `name_invalid` | 400 | – | Ungültiger Projektname. |
| `name_long` | 400 | – | Der Name darf höchstens 100 Zeichen lang sein. |
| `name_not_text` | 400 | – | Der Name muss Text sein. |
| `name_reserved` | 400 | – | Dieser Name ist unter Windows reserviert. (nur Windows) |
| `no_scan_root` | 400 | – | Es ist kein Scan-Ordner eingerichtet. Bitte zuerst in den Einstellungen einen hinzufügen. |
| `notes_not_text` | 400 | – | Notizen müssen Text sein. |
| `notes_too_long` | 400 | `max` | Notizen dürfen höchstens 20.000 Zeichen lang sein. |
| `old_data` | 409 | `name` | Zu „{name}“ gibt es noch Notizen, To-dos oder andere Angaben von einem früheren Ordner. Übernehmen oder löschen und neu anfangen? |
| `open_folder_missing` | 404 | `path` | Der Ordner wurde nicht gefunden: {path} |
| `open_target_unknown` | 400 | – | Unbekanntes Ziel. |
| `orphan_limits` | 409 | – | Zusammen wären die Angaben zu umfangreich (höchstens 200 To-dos, 30 Links und 20.000 Zeichen Notizen). |
| `orphan_not_found` | 404 | – | Zu diesem Pfad gibt es keine Angaben ohne Ordner mehr. |
| `path_invalid_chars` | 400 | – | Der Pfad enthält ungültige Zeichen. |
| `path_is_drive` | 400 | – | Ein ganzes Laufwerk (z. B. C:\) kann nicht hinzugefügt werden. Bitte einen Ordner darin wählen. |
| `path_not_absolute` | 400 | – | Bitte einen vollständigen Pfad angeben, z. B. D:\Projekte\Mein Projekt. |
| `path_required` | 400 | – | Bitte einen Pfad eingeben. |
| `path_system` | 400 | – | Systemordner (Windows, Programme) können nicht hinzugefügt werden. (macOS/Linux: z. B. `/usr`, `/etc`, `/System`) |
| `path_too_wide` | 400 | – | Dieser Ordner ist zu weit gefasst: Seine Unterordner sind ganze Benutzerordner, Laufwerke oder Programme. Bitte einen Ordner darin wählen. |
| `pinned_not_bool` | 400 | – | Ungültige Angabe beim Anpinnen. |
| `project_id_missing` | 400 | – | Projekt-ID fehlt. |
| `project_invalid` | 400 | – | Ungültiges Projekt. |
| `project_not_found` | 404 | – | Projekt wurde nicht gefunden. Bitte „Aktualisieren“ klicken. |
| `recycle_off` | 409 | – | Dieses Laufwerk hat keinen Papierkorb (ausgeschaltet, USB-Stick oder Netzlaufwerk). Bitte den Ordner selbst im Explorer löschen. (nur Windows) |
| `recycle_too_big` | 409 | `gb` | Der Ordner ist zu groß für den Papierkorb ({gb} GB). Bitte selbst im Explorer löschen. |
| `relocate_exists` | 409 | – | Dieser Ordner ist schon im Dashboard. |
| `relocate_not_manual` | 400 | – | Nur bei manuell hinzugefügten Projekten lässt sich der Pfad ändern. |
| `relocate_same` | 400 | – | Das ist derselbe Pfad. |
| `remove_not_manual` | 400 | – | Nur manuell hinzugefügte Projekte können aus dem Dashboard entfernt werden. Projekte aus Scan-Ordnern lassen sich ausblenden. |
| `scan_root_unknown` | 400 | – | Dieser Scan-Ordner ist nicht eingerichtet. |
| `scan_root_unreachable` | 404 | `path` | Der Scan-Ordner »{path}« ist nicht erreichbar. |
| `scanroot_duplicate` | 409 | `path` | Der Scan-Ordner »{path}« ist bereits enthalten. |
| `scanroot_not_path` | 400 | – | Jeder Scan-Ordner muss ein Pfad sein. |
| `scanroots_max` | 400 | `max` | Höchstens {max} Scan-Ordner. |
| `scanroots_not_list` | 400 | – | Ungültige Anfrage (Scan-Ordner müssen eine Liste sein). |
| `start_file_gone` | 404 | `file` | Die Startdatei »{file}« gibt es nicht mehr. |
| `start_file_missing` | 400 | `file` | Startziel: Die Datei »{file}« gibt es im Projekt nicht. |
| `start_file_outside` | 400 | – | Die Startdatei liegt nicht im Projektordner. |
| `start_file_required` | 400 | – | Startziel: Bitte eine Datei im Projekt angeben. |
| `start_format` | 400 | – | Startziel: ungültiges Format. |
| `start_none` | 400 | – | Für dieses Projekt ist kein Startziel eingestellt. |
| `start_outside_project` | 400 | – | Startziel: Die Datei muss innerhalb des Projektordners liegen. |
| `start_project_missing` | 400 | – | Der Projektordner fehlt, eine Startdatei kann nicht geprüft werden. |
| `start_type_invalid` | 400 | – | Startziel: ungültiger Typ. |
| `start_url_invalid` | 400 | – | Startziel: Bitte eine Webadresse mit http:// oder https:// angeben. |
| `start_url_stored_invalid` | 400 | – | Die gespeicherte Webadresse ist ungültig. |
| `start_value_not_text` | 400 | – | Startziel: Der Wert muss Text sein. |
| `todo_due_invalid` | 400 | – | Ungültiges Datum bei einem To-do. |
| `todo_empty` | 400 | – | Ein To-do darf nicht leer sein. |
| `todo_invalid` | 400 | – | Jedes To-do braucht einen Text und „done“ (true/false). |
| `todo_too_long` | 400 | `max` | Ein To-do darf höchstens {max} Zeichen lang sein. |
| `todos_not_list` | 400 | – | To-dos müssen eine Liste sein. |
| `todos_too_many` | 400 | `max` | Höchstens {max} To-dos pro Projekt. |
| `unknown_api` | 404 | – | Unbekannte Anfrage. |
| `vscode_not_found` | 404 | – | VS Code wurde nicht gefunden. Bitte VS Code installieren. |
