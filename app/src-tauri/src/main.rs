// ProjectDeck: Fenster mit der Oberfläche aus web/; alle Anfragen gehen über den Befehl `api`
// an das Backend (app/core), mit denselben Pfaden wie früher beim PowerShell-Server.

// Unter Windows kein Konsolenfenster im fertigen Programm
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use projectdeck_core::{Api, Body, Config, Dialogs, Request};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_updater::{Update, UpdaterExt};
use tauri_plugin_window_state::StateFlags;

/// Echte Dialoge des Systems über das Dialog-Plugin
struct TauriDialogs {
    app: AppHandle,
}

impl Dialogs for TauriDialogs {
    fn pick_folder(&self, initial: Option<&Path>, title: &str) -> Option<PathBuf> {
        let mut d = self.app.dialog().file().set_title(title);
        if let Some(dir) = initial {
            d = d.set_directory(dir);
        }
        if let Some(w) = self.app.get_webview_window("main") {
            d = d.set_parent(&w);
        }
        d.blocking_pick_folder().and_then(|p| p.into_path().ok())
    }

    fn save_file(&self, initial_dir: Option<&Path>, file_name: &str, title: &str) -> Option<PathBuf> {
        let mut d = self.app.dialog().file().set_title(title).set_file_name(file_name).add_filter("JSON", &["json"]);
        if let Some(dir) = initial_dir {
            d = d.set_directory(dir);
        }
        if let Some(w) = self.app.get_webview_window("main") {
            d = d.set_parent(&w);
        }
        d.blocking_save_file().and_then(|p| p.into_path().ok())
    }
}

struct Backend(Arc<Api>);

/// Zeile ins Protokoll (server.log)
fn log(app: &AppHandle, message: &str) {
    if let Some(api) = app.try_state::<Backend>() {
        api.0.log(message);
    }
}

/// Eine Anfrage aus dem Fenster: `invoke('api', { method, path, body })`.
/// Erfolg -> Antwort-JSON; Fehler -> `{ error, code, params? }` wie beim HTTP-Server.
#[tauri::command]
async fn api(state: tauri::State<'_, Backend>, method: String, path: String, body: Option<Value>) -> Result<Value, Value> {
    let api = state.0.clone();
    let body = match body {
        Some(Value::Null) | None => Body::None,
        Some(v) => Body::Json(v),
    };
    let req = Request::new(&method, &path, body);
    // Dateizugriffe und Dialoge blockieren: nicht auf dem Haupt-Thread
    let res = tauri::async_runtime::spawn_blocking(move || api.handle(&req))
        .await
        .map_err(|e| json!({ "error": e.to_string(), "code": "internal" }))?;
    if res.is_error() {
        Err(res.body)
    } else {
        Ok(res.body)
    }
}

/// Gefundenes, noch nicht installiertes Update (zwischen update_check und update_install)
struct PendingUpdate(Mutex<Option<Update>>);

/// Auf ein neues GitHub-Release prüfen. `null` = aktuell, sonst `{ version, notes }`.
/// Das Fenster fragt dann nach, bevor es `update_install` aufruft.
#[tauri::command]
async fn update_check(app: AppHandle, pending: tauri::State<'_, PendingUpdate>) -> Result<Option<Value>, String> {
    let builder = app.updater_builder();
    #[cfg(windows)]
    let builder = {
        let app = app.clone();
        builder.on_before_exit(move || before_installer(&app))
    };
    let update = builder.build().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())?;
    let info = update.as_ref().map(|u| json!({ "version": u.version, "notes": u.body }));
    *pending.0.lock().unwrap_or_else(|p| p.into_inner()) = update;
    Ok(info)
}

/// Windows: Das läuft direkt vor dem Start des Installers; danach beendet das Plugin das Programm. Ohne diese Funktion
/// ruft es `cleanup_before_exit` auf, und das gibt auch die Sperre von single-instance frei. Startet der Installer dann
/// nicht (z. B. von Windows blockiert), öffnet jeder weitere Start ein zweites Programm mit denselben Daten.
/// Nötig ist nur, das Symbol neben der Uhr zu entfernen; es bliebe sonst nach dem Ende stehen.
#[cfg(windows)]
fn before_installer(app: &AppHandle) {
    if let Some(tray) = app.remove_tray_by_id(TRAY_ID) {
        let _ = tray.set_visible(false);
    }
}

/// Gefundenes Update herunterladen (Signatur wird geprüft), installieren und neu starten.
#[tauri::command]
async fn update_install(app: AppHandle, pending: tauri::State<'_, PendingUpdate>) -> Result<(), String> {
    // Nur kopieren: Schlägt der Download fehl, kann die Oberfläche es noch einmal versuchen
    let update = pending.0.lock().unwrap_or_else(|p| p.into_inner()).clone();
    let update = update.ok_or_else(|| "Kein Update gefunden".to_string())?;
    log(&app, &format!("Update auf {} wird installiert", update.version));
    if let Err(e) = update.download_and_install(|_, _| {}, || {}).await {
        log(&app, &format!("Update fehlgeschlagen: {e}"));
        // Windows: Die Meldung soll zu sehen sein, auch wenn das Fenster inzwischen versteckt oder verdeckt ist. Das
        // Symbol neben der Uhr ist jetzt weg (before_installer); die Oberfläche richtet es über `set_hotkey` neu ein.
        #[cfg(windows)]
        show_main(&app);
        return Err(e.to_string());
    }
    app.restart()
}

/// macOS: Nach einem Update startet Tauri das Programm mit `open -g` im Hintergrund neu; das Fenster kann hinter
/// anderen bleiben.
/// Daher merkt sich das Programm seine Version; ist es eine andere als beim letzten Start, holt es sich nach vorne.
/// Das geht über `open`, weil macOS Programmen im Hintergrund das Vordrängeln sonst verweigern kann.
#[cfg(target_os = "macos")]
fn front_after_update(app: &AppHandle, data_dir: &Path) {
    let file = data_dir.join("last-version");
    let version = app.package_info().version.to_string();
    let last = std::fs::read_to_string(&file).ok();
    if last.as_deref().map(str::trim) == Some(version.as_str()) {
        return;
    }
    let _ = std::fs::write(&file, &version);
    // Allererster Start: Das Fenster ist ohnehin vorne
    if last.is_none() && !data_dir.join("dashboard.json").exists() {
        return;
    }
    let Some(bundle) = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.ancestors().find(|p| p.extension().is_some_and(|e| e == "app")).map(Path::to_path_buf))
    else {
        return;
    };
    std::thread::spawn(move || {
        // Erst muss das Programm fertig gestartet sein
        std::thread::sleep(Duration::from_secs(1));
        let _ = std::process::Command::new("/usr/bin/open").arg(bundle).status();
    });
}

/// Speichern beim Schließen: Die Oberfläche speichert Eingaben erst 0,6 s nach der letzten Änderung.
/// Wird das Fenster vorher geschlossen, hält Rust es offen und schickt CLOSE_EVENT; die Oberfläche speichert
/// und ruft dann `close_ready` auf. Sie bestätigt sofort mit `close_ack`: Ab dann entscheidet sie, wann das Fenster
/// schließt (langsames Speichern, Rückfrage bei nicht gespeicherten Änderungen). Ohne Bestätigung (Oberfläche
/// hängt) schließt es nach CLOSE_TIMEOUT.
/// (`pagehide` reicht in der App nicht: Beim Schließen endet der Prozess, bevor die Anfrage ankommt.)
const CLOSE_EVENT: &str = "projectdeck://close-requested";
const CLOSE_TIMEOUT: Duration = Duration::from_secs(3);

#[derive(Default)]
struct CloseGuard {
    /// Die Oberfläche hört auf CLOSE_EVENT (sonst sofort schließen, z. B. wenn die Seite nicht geladen hat)
    armed: AtomicBool,
    /// CLOSE_EVENT ist unterwegs und noch nicht bestätigt (z. B. zweiter Klick auf das X)
    closing: AtomicBool,
    /// Zählt die Bestätigungen: Ein Zeitlimit gilt nur, solange seit seinem Start keine kam
    acks: AtomicU64,
}

/// Die Oberfläche meldet: Sie hört auf CLOSE_EVENT und speichert vor dem Schließen.
#[tauri::command]
fn close_guard(guard: tauri::State<'_, CloseGuard>) {
    guard.armed.store(true, Ordering::SeqCst);
}

/// Die Oberfläche hat CLOSE_EVENT bekommen und kümmert sich: Zeitlimit aufheben.
#[tauri::command]
fn close_ack(guard: tauri::State<'_, CloseGuard>) {
    guard.acks.fetch_add(1, Ordering::SeqCst);
    guard.closing.store(false, Ordering::SeqCst);
}

/// Die Oberfläche hat alles gespeichert: Fenster jetzt schließen, im Hintergrundbetrieb nur verstecken.
#[tauri::command]
fn close_ready(window: tauri::Window, background: tauri::State<'_, Background>) {
    if background.active() && !background.leaving.load(Ordering::SeqCst) {
        let _ = window.hide();
    } else {
        let _ = window.destroy();
    }
}

fn on_close_requested(window: &tauri::Window, api: &tauri::CloseRequestApi) {
    let guard = window.state::<CloseGuard>();
    if !guard.armed.load(Ordering::SeqCst) {
        return;
    }
    api.prevent_close();
    let background = window.state::<Background>();
    let quit = background.quit_requested.swap(false, Ordering::SeqCst);
    if guard.closing.swap(true, Ordering::SeqCst) {
        if quit {
            background.leaving.store(true, Ordering::SeqCst);
        }
        return;
    }
    background.leaving.store(quit, Ordering::SeqCst);
    let acks = guard.acks.load(Ordering::SeqCst);
    if window.emit(CLOSE_EVENT, ()).is_err() {
        let _ = window.destroy();
        return;
    }
    let w = window.clone();
    std::thread::spawn(move || {
        std::thread::sleep(CLOSE_TIMEOUT);
        if w.state::<CloseGuard>().acks.load(Ordering::SeqCst) == acks {
            let _ = w.destroy();
        }
    });
}

/// Tastenkürzel von überall. Solange eins eingerichtet ist, läuft das Programm nach dem Schließen des Fensters
/// versteckt weiter. Die Einstellung merkt sich die Oberfläche; sie ruft beim Start `set_hotkey` auf.
const QUICK_EVENT: &str = "projectdeck://quick-open";

#[derive(Default)]
struct Background {
    /// Eingerichtetes Kürzel, z. B. „Ctrl+Alt+P“
    shortcut: Mutex<Option<String>>,
    /// Das Plugin wird erst beim Einschalten geladen
    plugin: AtomicBool,
    /// Beenden verlangt (Symbol-Menü, ⌘Q, Knopf): Die nächste Schließen-Anfrage beendet das Programm
    quit_requested: AtomicBool,
    /// Das laufende Schließen beendet das Programm, statt das Fenster zu verstecken
    leaving: AtomicBool,
}

impl Background {
    fn active(&self) -> bool {
        self.shortcut.lock().unwrap_or_else(|p| p.into_inner()).is_some()
    }
}

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Das Fenster startet versteckt (`visible` in tauri.conf.json) und erscheint erst, wenn die Oberfläche geladen ist.
/// Sonst blitzt vorher ein leeres weißes Fenster in falscher Größe auf. Lädt sie nicht, erscheint es nach REVEAL_TIMEOUT.
const REVEAL_TIMEOUT: Duration = Duration::from_secs(4);

#[derive(Default)]
struct Revealed(AtomicBool);

fn reveal(app: &AppHandle) {
    if app.state::<Revealed>().0.swap(true, Ordering::SeqCst) {
        return;
    }
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        // Unter macOS würde sich das Programm damit vor andere drängeln (tests/macos-app.sh)
        #[cfg(windows)]
        let _ = w.set_focus();
    }
}

fn quick_open(app: &AppHandle) {
    let Some(w) = app.get_webview_window("main") else { return };
    // War das Fenster versteckt, versteckt es die Oberfläche nach dem Öffnen wieder
    let hidden = !w.is_visible().unwrap_or(true);
    show_main(app);
    let _ = w.emit(QUICK_EVENT, json!({ "hidden": hidden }));
}

/// Beenden wie mit dem X: erst speichern, dann schließen; danach endet das Programm.
fn request_quit(app: &AppHandle) {
    match app.get_webview_window("main") {
        Some(w) => {
            app.state::<Background>().quit_requested.store(true, Ordering::SeqCst);
            let _ = w.close();
        }
        None => app.exit(0),
    }
}

/// Tastenkürzel einrichten (`null` = aus). `open` und `quit` sind die Texte im Menü des Symbols.
/// Ist das neue Kürzel belegt, bleibt das bisherige. (Nicht async: läuft dadurch auf dem Haupt-Thread, wie es
/// Tastenkürzel und Symbol unter macOS verlangen.)
#[tauri::command]
fn set_hotkey(
    app: AppHandle,
    background: tauri::State<'_, Background>,
    shortcut: Option<String>,
    open: String,
    quit: String,
) -> Result<(), String> {
    let mut current = background.shortcut.lock().unwrap_or_else(|p| p.into_inner());
    if *current != shortcut {
        if let Some(new) = &shortcut {
            if !background.plugin.load(Ordering::SeqCst) {
                app.plugin(tauri_plugin_global_shortcut::Builder::new().build()).map_err(|e| e.to_string())?;
                background.plugin.store(true, Ordering::SeqCst);
            }
            app.global_shortcut()
                .on_shortcut(new.as_str(), |app, _, event| {
                    if event.state == ShortcutState::Pressed {
                        quick_open(app);
                    }
                })
                .map_err(|e| e.to_string())?;
        }
        if let Some(old) = current.take() {
            let _ = app.global_shortcut().unregister(old.as_str());
        }
        *current = shortcut;
    }
    let on = current.is_some();
    drop(current);
    if let Err(e) = update_tray(&app, on, &open, &quit) {
        log(&app, &format!("Symbol neben der Uhr: {e}"));
    }
    Ok(())
}

/// Nach dem Schnellöffnen wieder verstecken (nur im Hintergrundbetrieb, sonst käme man nicht mehr heran)
#[tauri::command]
fn hide_window(window: tauri::Window, background: tauri::State<'_, Background>) {
    if background.active() {
        let _ = window.hide();
    }
}

#[tauri::command]
fn show_window(app: AppHandle) {
    show_main(&app);
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    request_quit(&app);
}

const TRAY_OPEN_ID: &str = "projectdeck-tray-open";
const TRAY_QUIT_ID: &str = "projectdeck-tray-quit";
#[cfg(not(target_os = "linux"))]
const TRAY_ID: &str = "projectdeck";

#[cfg(target_os = "linux")]
fn update_tray(_app: &AppHandle, _on: bool, _open: &str, _quit: &str) -> tauri::Result<()> {
    Ok(())
}

#[cfg(not(target_os = "linux"))]
fn update_tray(app: &AppHandle, on: bool, open: &str, quit: &str) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    if !on {
        let _ = app.remove_tray_by_id(TRAY_ID);
        return Ok(());
    }
    let open = MenuItem::with_id(app, TRAY_OPEN_ID, open, true, None::<&str>)?;
    let quit = MenuItem::with_id(app, TRAY_QUIT_ID, quit, true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        return tray.set_menu(Some(menu));
    }
    // Die Menüpunkte behandelt on_menu_event in main()
    let mut tray = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip(&app.package_info().name)
        .menu(&menu)
        .show_menu_on_left_click(cfg!(target_os = "macos"))
        .on_tray_icon_event(|tray, event| {
            let left_up = matches!(
                event,
                TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. }
            );
            if left_up && !cfg!(target_os = "macos") {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

/// macOS: Der eingebaute Menüpunkt „Quit“ (⌘Q) beendet das Programm sofort über `NSApp terminate:`, ohne
/// `CloseRequested` oder ein abfangbares `ExitRequested` (tauri-apps/tauri#9198). Deshalb ersetzt ein eigener
/// Menüpunkt mit demselben Kürzel ihn; der speichert wie ein Klick auf das X und beendet dann (`request_quit`).
/// Nicht abfangbar bleiben „Beenden“ im Dock und Abmelden/Neustart des Mac.
const QUIT_MENU_ID: &str = "projectdeck-quit";

#[cfg(target_os = "macos")]
fn macos_menu(app: &AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{Menu, MenuItem, MenuItemKind};
    let menu = Menu::default(app)?;
    // Das erste Untermenü ist das App-Menü; sein letzter Eintrag ist „Quit“
    if let Some(app_menu) = menu.items()?.first().and_then(|i| i.as_submenu().cloned()) {
        let items = app_menu.items()?;
        if let Some(MenuItemKind::Predefined(_)) = items.last() {
            app_menu.remove_at(items.len() - 1)?;
            let text = format!("Quit {}", app.package_info().name);
            app_menu.append(&MenuItem::with_id(app, QUIT_MENU_ID, text, true, Some("CmdOrCtrl+Q"))?)?;
        }
    }
    Ok(menu)
}

/// Vorschlag für den ersten Scan-Ordner: ein vorhandener Projekte-Ordner im Benutzerordner
fn default_scan_root(home: Option<PathBuf>, documents: Option<PathBuf>) -> Option<String> {
    let mut candidates = Vec::new();
    if let Some(h) = &home {
        for n in ["Projekte", "Projects", "projects", "source/repos", "dev", "Code", "code"] {
            candidates.push(h.join(n));
        }
    }
    if let Some(d) = &documents {
        for n in ["Projekte", "Projects"] {
            candidates.push(d.join(n));
        }
    }
    candidates
        .into_iter()
        .find(|p| p.is_dir())
        .and_then(|p| projectdeck_core::paths::norm_or_none(&p.to_string_lossy()))
}

/// Für die automatischen Tests (tests/e2e): Init-Skript, das Konsolenfehler und Toasts sammelt (PROJECTDECK_E2E=1) oder
/// die Frage nach einem Update bestätigt (PROJECTDECK_E2E=update).
/// Nur im Debug-Build, im fertigen Programm nie enthalten.
#[cfg(debug_assertions)]
fn e2e_hooks<R: tauri::Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    let script = match std::env::var("PROJECTDECK_E2E").as_deref() {
        Ok("1") => include_str!("e2e-hooks.js"),
        Ok("update") => include_str!("e2e-update.js"),
        _ => return builder,
    };
    builder.plugin(tauri::plugin::Builder::<R>::new("e2e-hooks").js_init_script(script).build())
}

#[cfg(not(debug_assertions))]
fn e2e_hooks<R: tauri::Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    builder
}

fn main() {
    let builder = tauri::Builder::default()
        // zuerst: Ein zweiter Start holt nur das vorhandene Fenster nach vorne
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        // Ohne VISIBLE: Wurde das Programm versteckt beendet, soll das Fenster beim nächsten Start trotzdem erscheinen
        .plugin(tauri_plugin_window_state::Builder::default().with_state_flags(StateFlags::all() & !StateFlags::VISIBLE).build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build());
    #[cfg(target_os = "macos")]
    let builder = builder.menu(macos_menu);
    let builder = builder.on_menu_event(|app, event| match event.id().as_ref() {
        QUIT_MENU_ID | TRAY_QUIT_ID => request_quit(app),
        TRAY_OPEN_ID => show_main(app),
        _ => {}
    });
    e2e_hooks(builder)
        .manage(PendingUpdate(Mutex::new(None)))
        .manage(CloseGuard::default())
        .manage(Background::default())
        .manage(Revealed::default())
        .on_page_load(|webview, payload| {
            if matches!(payload.event(), PageLoadEvent::Finished) {
                reveal(webview.app_handle());
            }
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                on_close_requested(window, api);
            }
        })
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            #[cfg(target_os = "macos")]
            front_after_update(app.handle(), &data_dir);
            let cfg = Config {
                data_dir,
                default_scan_root: default_scan_root(app.path().home_dir().ok(), app.path().document_dir().ok()),
                dash_dir: None,
            };
            let api = Api::new(cfg, Box::new(TauriDialogs { app: app.handle().clone() }));
            api.log(&format!("ProjectDeck {} gestartet", app.package_info().version));
            app.manage(Backend(Arc::new(api)));
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(REVEAL_TIMEOUT);
                reveal(&handle);
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            api,
            update_check,
            update_install,
            close_guard,
            close_ack,
            close_ready,
            set_hotkey,
            hide_window,
            show_window,
            quit_app
        ])
        .build(tauri::generate_context!())
        .expect("ProjectDeck konnte nicht starten")
        .run(|_app, _event| {
            // Klick auf das Symbol im Dock, während das Fenster versteckt ist
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { has_visible_windows: false, .. } = _event {
                show_main(_app);
            }
        });
}
