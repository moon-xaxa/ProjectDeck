# ProjectDeck

Lokales Dashboard, über das sich alle Projekte finden und starten lassen. Läuft komplett offline:
ein kleiner PowerShell-Server (Port 8765) und ein Edge-Fenster im App-Modus.

## Starten

Doppelklick auf **„ProjectDeck“** auf dem Desktop. Ein zweiter Klick holt das offene Fenster nach vorne.
Wird das Fenster geschlossen, beendet sich der Server nach etwa 20 Sekunden von selbst.
Fehlt die Verknüpfung: `install.ps1` ausführen (Rechtsklick → „Mit PowerShell ausführen“). Es gibt keinen Autostart.

**Erster Start:** Gibt es noch keine `data\dashboard.json`, fragt eine Begrüßung, wo die Projekte liegen
(Vorschlag übernehmen, anderen Ordner angeben oder eine Sicherung importieren). „Überspringen“ beginnt ohne
Scan-Ordner; Projekte lassen sich dann einzeln hinzufügen, Scan-Ordner später in den Einstellungen.

**Sprache:** Deutsch oder Englisch, unter Zahnrad → Einstellungen → Sprache (Standard: wie das System).

## Projekte

- **Automatisch:** Jeder Unterordner eines Scan-Ordners ist ein Projekt (Vorschlag beim ersten Start: der
  Ordner, in dem das Dashboard liegt). Ordner, die mit `.` beginnen oder versteckt sind, erscheinen nicht.
- **Projekt hinzufügen:** Pfad eines Ordners von anderswo einfügen (Anführungszeichen von „Als Pfad kopieren“
  werden entfernt) oder „Durchsuchen …“. Wahlweise als einzelnes Projekt oder als weiterer Scan-Ordner.
- **Neues Projekt:** legt einen neuen Ordner im Scan-Ordner an.
- **Ausblenden** versteckt ein Projekt, ohne den Ordner anzufassen („Ausgeblendete anzeigen“ zeigt es wieder).
  **Aus Dashboard entfernen** (manuelle Projekte) lässt den Ordner ebenfalls unangetastet.
  **Projekt löschen** (nur Projekte aus Scan-Ordnern) verschiebt den Ordner in den Papierkorb.
- Fehlt ein manuell hinzugefügter Ordner, wird die Karte grau; mit „Pfad ändern“ lässt er sich neu zuordnen.

## Kategorien, Beschreibung, Suche, Starten

- Jedes Projekt hat genau eine Kategorie (oder „Ohne Kategorie“) und eine Kurzbeschreibung (max. 200 Zeichen).
  Kategorien anlegen, umbenennen, umfärben und löschen: Zahnrad → Einstellungen oder „Neue Kategorie …“ im Projekt.
- **To-dos:** Auf jeder Karte zeigt eine Zeile den Stand (z. B. „2 offen · 3 erledigt“); ein Klick klappt die
  Liste auf. Neue Aufgabe eintippen und Enter, abhaken, mit × löschen; `Esc` leert das Feld bzw. klappt zu.
  Erledigte wandern eingeklappt nach „Erledigt“ und lassen sich dort zurückholen oder gesammelt löschen. Im
  Projekt-Panel steht dieselbe Liste, dort lassen sich die Texte auch ändern. Höchstens 200 pro Projekt.
- Die Suche (`/` oder `Strg+K`, `Esc` leert) durchsucht Name, Beschreibung, Kategorie, Notizen, To-dos und Pfad.
  Groß/klein und Umlaute sind egal, mehrere Wörter müssen alle vorkommen.
- **Startziel** (im Projekt-Panel): eine Datei im Projektordner (`.bat`, `.cmd`, `.ps1`, `.exe`, `.lnk`,
  `index.html` …) oder eine Webadresse. Dann erscheint auf der Karte der Button „Starten“.

## Sichern und Wiederherstellen

Zahnrad → Einstellungen → Daten:
- **Exportieren …** speichert Scan-Ordner, Kategorien und alle Projektangaben als JSON-Datei.
- **Importieren …** ersetzt alle Daten durch die einer Sicherung. Die bisherige Datei bleibt vorher als
  `data\dashboard.json.vor-import-<Zeitstempel>` liegen; die letzten fünf solcher Sicherungen werden behalten.
  Ungültige Dateien werden abgelehnt, ohne etwas zu ändern.

## Wo die Daten liegen

- `data\dashboard.json`: alle Eingaben (Einstellungen, Kategorien, Beschreibungen, Status, Notizen, To-dos …).
  Ist die Datei kaputt, wird sie als `dashboard.json.bak-<Zeitstempel>` gesichert und leer neu begonnen.
- `data\server.log`: Protokoll des Servers.
- Edge-Profil des Fensters: `%LOCALAPPDATA%\Projekt-Dashboard\edge-profile\` (Ordnername von vor der
  Umbenennung). Es enthält nur Zwischenspeicher und Fenstereinstellungen, nichts
  Wichtiges. Fehlt es (z. B. nach Neuinstallation von Windows), legt `start.ps1` es beim nächsten Start neu an:
  als Kopie von `data\edge-profile\` (ohne Caches), falls vorhanden, sonst leer. Alles Nötige steckt also im
  Projektordner; die Desktop-Verknüpfung erzeugt `install.ps1` neu.
- `_vorlage\`: die ursprüngliche Vorlage, nur als Referenz.

## Für Entwickler

- **Demo-Modus:** `http://localhost:8765/?demo` zeigt erfundene Beispielprojekte statt der echten (für
  Bildschirmfotos). Er läuft auch, wenn `web\` von einem beliebigen anderen Webserver kommt. Nichts verlässt den
  Browser, Änderungen gehen beim Neuladen verloren, es werden keine Ordner geöffnet.
- **Schnittstelle:** alle Endpunkte und Fehlercodes in [docs/API.md](docs/API.md).
- **Referenztests:** `node tests/api-test.mjs` startet einen eigenen Server mit Testdaten in einem
  Temp-Ordner (die echten Daten bleiben unberührt) und vergleicht alle Antworten mit `tests\golden\api.json`.
  Nach gewollten Änderungen mit `--update` die Referenz neu schreiben.
- **App-Symbole:** `assets\icons\` (PNG 16–1024 px und `icon.ico`), erzeugt aus `assets\icon.svg`.
  `assets\icon.ico` ist das Symbol der heutigen Version (Verknüpfung, Favicon).
- **Umbau zur eigenständigen App** (Tauri/Rust, Windows/macOS/Linux): [PLAN-APP.md](PLAN-APP.md).

## Deinstallieren

Verknüpfung „ProjectDeck“ vom Desktop löschen, diesen Ordner löschen und `%LOCALAPPDATA%\Projekt-Dashboard\` löschen.
