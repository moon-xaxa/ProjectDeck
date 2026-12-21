<p align="center">
  <img src="assets/icons/icon-128.png" width="96" alt="">
</p>

<h1 align="center">ProjectDeck</h1>

<p align="center">
  All your project folders at a glance: status, deadlines, notes, links and to-dos,<br>
  and one click to open a project in the file manager, VS Code or its start script.<br>
  For Windows, macOS and Linux. Small (about 4 MB), fast, fully offline.
</p>

<p align="center">
  <a href="#download">Download</a> ·
  <a href="#features">Features</a> ·
  <a href="#first-start-warnings">First-start warnings</a> ·
  <a href="#deutsch">Deutsch</a>
</p>

![ProjectDeck showing a set of example projects as cards](docs/screenshots/overview.png)

## Download

Get the installer for your system from the [latest release](https://github.com/moon-xaxa/ProjectDeck/releases/latest):

| System | File |
|---|---|
| Windows 10/11 | `ProjectDeck_x.y.z_x64-setup.exe` (recommended) or `ProjectDeck_x.y.z_x64_en-US.msi` |
| macOS, Apple Silicon (M1 and later) | `ProjectDeck_x.y.z_aarch64.dmg` |
| macOS, Intel | `ProjectDeck_x.y.z_x64.dmg` |
| Linux (x86-64) | `ProjectDeck_x.y.z_amd64.AppImage` (any distribution), `_amd64.deb` (Debian, Ubuntu) or `ProjectDeck-x.y.z-1.x86_64.rpm` (Fedora, openSUSE) |

ProjectDeck updates itself: at startup it checks for a new release and asks before installing it.

### First-start warnings

ProjectDeck is not code-signed (signing certificates cost money every year). Your system will therefore
warn you the first time you open it. This is expected.

- **Windows:** SmartScreen shows "Windows protected your PC". Click **More info → Run anyway**.
- **macOS:** On the first try, macOS refuses to open the app. Open **System Settings → Privacy & Security**,
  scroll down and click **Open Anyway** next to ProjectDeck. If macOS says the app "is damaged", run
  `xattr -dr com.apple.quarantine /Applications/ProjectDeck.app` in Terminal once.
- **Linux (AppImage):** make the file executable first (`chmod +x ProjectDeck_*.AppImage`).

## Features

- **Every folder is a project.** Pick one or more *scan folders*; each subfolder becomes a card. You can also
  add single folders from anywhere, or create a new project folder from inside the app. Folders starting
  with `.` (and hidden folders on Windows) are left out.
- **Status, priority, deadline, category** for each project, plus a short description, notes and links.
  Filter and sort by any of them.
- **To-dos** on every card: type and press Enter, tick off, and bring back done items when needed.
- **Last changed:** each card shows when something in the folder was last edited (folders like
  `node_modules` and `.git` are ignored).
- **Open with one click:** in the file manager, in VS Code, or with a *start target*: a file in the project
  (`.bat`, `.ps1`, `.exe`, `.sh`, `.command`, `.app`, `index.html` …) or a web address.
- **Search** with `/` or `Ctrl+K` (`⌘ K` on macOS) across names, descriptions, categories, notes, to-dos and paths.
- **Hide** projects without touching their folders; **delete** a scanned project, which moves its folder to
  the trash.
- **Backup:** export all your data to a JSON file and import it again (Settings → Data).
- **English and German**, following your system language; switch it in Settings.

![The project panel with status, deadline, notes and to-dos](docs/screenshots/project.png)

## Your data

Everything stays on your computer. ProjectDeck never changes the contents of your project folders;
it only reads them to find files and the last change, and it moves a folder to the trash only when you
explicitly delete a project.

Your settings and project details are stored in one file, `dashboard.json`, in:

| System | Folder |
|---|---|
| Windows | `%APPDATA%\io.github.moon-xaxa.projectdeck\` |
| macOS | `~/Library/Application Support/io.github.moon-xaxa.projectdeck/` |
| Linux | `~/.local/share/io.github.moon-xaxa.projectdeck/` |

Before an import, the previous file is kept as `dashboard.json.vor-import-<time>` (the last five are kept).
If the file is ever damaged, it is set aside as `dashboard.json.bak-<time>` and ProjectDeck starts fresh.
The same folder holds a small log, `server.log`.

The only network access is the update check against this GitHub repository.

## Building from source

You need [Rust](https://rustup.rs) (stable), [Node.js](https://nodejs.org) and the
[Tauri prerequisites](https://tauri.app/start/prerequisites/) for your system.

```sh
cd app
npm ci
npx tauri dev            # run the app in development mode
npx tauri build          # build the installers
```

`tauri build` signs the update packages and needs the updater key (`TAURI_SIGNING_PRIVATE_KEY`). Without it,
set `bundle.createUpdaterArtifacts` to `false` in `app/src-tauri/tauri.conf.json` for your local build.

The user interface in `web/` is plain HTML, CSS and JavaScript with no build step. The backend is the crate
`app/core` (no Tauri dependency); `app/src-tauri` is a thin shell around it. All endpoints are described in
[docs/API.md](docs/API.md).

**Project layout**

| Folder | Contents |
|---|---|
| `app/` | Tauri project: `core/` (backend), `src-tauri/` (app shell, icons, config) |
| `web/` | user interface (HTML, CSS, JavaScript), translations in `web/i18n/`, demo data in `web/demo.js` |
| `assets/` | app icon (`icon.svg`) and the PNG/ICO sizes made from it |
| `docs/` | API description and README screenshots |
| `tests/` | reference tests of the API (`api-test.mjs`, `golden/`) and the UI test of the real app (`e2e/`) |
| `legacy/` | the older Windows-only version (see below) |
| `.github/workflows/` | CI, UI test and release builds |

**Tests**

```sh
cd app
cargo test -p projectdeck-core
cargo build -p projectdeck-core --features dev-server --bin api-server
cd ..
node tests/api-test.mjs --rust     # reference tests against the Rust backend (Windows only)
```

The UI test of the real app (`tests/e2e/`) runs in CI on Windows and Linux. Do not run it on your own
computer: it deletes the app's data folder.

**Demo mode:** open `web/index.html?demo` through any local web server (for example
`python -m http.server` in `web/`) to try the interface with made-up projects. Nothing leaves the browser,
and changes are gone after a reload. The screenshots above come from this mode.

**Legacy version:** `legacy/` holds the older Windows-only version (a PowerShell server plus an Edge app
window; `install.ps1` creates a desktop shortcut). It serves as the reference for the tests
(`node tests/api-test.mjs` without `--rust`) and will be removed.

## License

[MIT](LICENSE)

---

## Deutsch

**ProjectDeck** zeigt alle Projektordner als Karten mit Status, Priorität, Deadline, Notizen, Links und
To-dos und öffnet ein Projekt mit einem Klick im Explorer/Finder, in VS Code oder über sein Startskript.
Für Windows, macOS und Linux, klein (etwa 4 MB) und komplett offline.

**Herunterladen:** Den Installer für dein System gibt es beim
[neuesten Release](https://github.com/moon-xaxa/ProjectDeck/releases/latest) (Tabelle oben unter
[Download](#download)). Updates installiert ProjectDeck selbst, nach Rückfrage.

**Warnung beim ersten Start:** Das Programm ist nicht signiert, deshalb warnt das System einmalig.
- **Windows:** „Der Computer wurde durch Windows geschützt“ → **Weitere Informationen → Trotzdem ausführen**.
- **macOS:** Nach dem ersten Versuch unter **Systemeinstellungen → Datenschutz & Sicherheit** nach unten
  scrollen und **Trotzdem öffnen** wählen. Meldet macOS, die App sei „beschädigt“, einmal im Terminal
  `xattr -dr com.apple.quarantine /Applications/ProjectDeck.app` ausführen.
- **Linux (AppImage):** Datei zuerst ausführbar machen (`chmod +x ProjectDeck_*.AppImage`).

**Erster Start:** ProjectDeck schlägt einen Ordner vor, in dem deine Projekte liegen (z. B. `~/Projekte`),
du kannst einen anderen wählen, eine Sicherung importieren oder ohne Scan-Ordner beginnen.
Die Sprache folgt dem System und lässt sich unter Zahnrad → Einstellungen → Sprache umstellen.

**Daten:** Alles bleibt auf deinem Rechner, in der Datei `dashboard.json` im oben unter
[Your data](#your-data) genannten Ordner. Sichern und Wiederherstellen über Zahnrad → Einstellungen → Daten.
Projektordner werden nur gelesen; in den Papierkorb kommt ein Ordner nur, wenn du ein Projekt ausdrücklich löschst.
