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
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_updater::{Update, UpdaterExt};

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
    let update = app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())?;
    let info = update.as_ref().map(|u| json!({ "version": u.version, "notes": u.body }));
    *pending.0.lock().unwrap_or_else(|p| p.into_inner()) = update;
    Ok(info)
}

/// Gefundenes Update herunterladen (Signatur wird geprüft), installieren und neu starten.
#[tauri::command]
async fn update_install(app: AppHandle, pending: tauri::State<'_, PendingUpdate>) -> Result<(), String> {
    // Nur kopieren: Schlägt der Download fehl, kann die Oberfläche es noch einmal versuchen
    let update = pending.0.lock().unwrap_or_else(|p| p.into_inner()).clone();
    let update = update.ok_or_else(|| "Kein Update gefunden".to_string())?;
    if let Some(api) = app.try_state::<Backend>() {
        api.0.log(&format!("Update auf {} wird installiert", update.version));
    }
    update.download_and_install(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
    app.restart()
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

/// Die Oberfläche hat alles gespeichert: Fenster jetzt schließen.
#[tauri::command]
fn close_ready(window: tauri::Window) {
    let _ = window.destroy();
}

fn on_close_requested(window: &tauri::Window, api: &tauri::CloseRequestApi) {
    let guard = window.state::<CloseGuard>();
    if !guard.armed.load(Ordering::SeqCst) {
        return;
    }
    api.prevent_close();
    if guard.closing.swap(true, Ordering::SeqCst) {
        return;
    }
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

/// macOS: Der eingebaute Menüpunkt „Quit“ (⌘Q) beendet das Programm sofort über `NSApp terminate:`, ohne
/// `CloseRequested` oder ein abfangbares `ExitRequested` (tauri-apps/tauri#9198). Deshalb ersetzt ein eigener
/// Menüpunkt mit demselben Kürzel ihn; der schließt das Fenster wie ein Klick auf das X (`on_close_requested`).
/// Nicht abfangbar bleiben „Beenden“ im Dock und Abmelden/Neustart des Mac.
#[cfg(target_os = "macos")]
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

/// Für den automatischen Oberflächentest (tests/e2e): Init-Skript, das Konsolenfehler und Toasts sammelt.
/// Nur im Debug-Build und nur mit PROJECTDECK_E2E=1, im fertigen Programm nie enthalten.
#[cfg(debug_assertions)]
fn e2e_hooks<R: tauri::Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    if std::env::var("PROJECTDECK_E2E").as_deref() == Ok("1") {
        builder.plugin(tauri::plugin::Builder::<R>::new("e2e-hooks").js_init_script(include_str!("e2e-hooks.js")).build())
    } else {
        builder
    }
}

#[cfg(not(debug_assertions))]
fn e2e_hooks<R: tauri::Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    builder
}

fn main() {
    let builder = tauri::Builder::default()
        // zuerst: Ein zweiter Start holt nur das vorhandene Fenster nach vorne
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build());
    #[cfg(target_os = "macos")]
    let builder = builder.menu(macos_menu).on_menu_event(|app, event| {
        if event.id().as_ref() == QUIT_MENU_ID {
            match app.get_webview_window("main") {
                // löst CloseRequested aus wie das X: erst speichern, dann schließen (danach endet das Programm)
                Some(w) => {
                    let _ = w.close();
                }
                None => app.exit(0),
            }
        }
    });
    e2e_hooks(builder)
        .manage(PendingUpdate(Mutex::new(None)))
        .manage(CloseGuard::default())
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                on_close_requested(window, api);
            }
        })
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let cfg = Config {
                data_dir,
                default_scan_root: default_scan_root(app.path().home_dir().ok(), app.path().document_dir().ok()),
                dash_dir: None,
            };
            let api = Api::new(cfg, Box::new(TauriDialogs { app: app.handle().clone() }));
            api.log(&format!("ProjectDeck {} gestartet", app.package_info().version));
            app.manage(Backend(Arc::new(api)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![api, update_check, update_install, close_guard, close_ack, close_ready])
        .run(tauri::generate_context!())
        .expect("ProjectDeck konnte nicht starten");
}
