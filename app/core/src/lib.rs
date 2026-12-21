//! Backend von ProjectDeck: beantwortet dieselben Anfragen wie früher der PowerShell-Server
//! (`GET /api/projects` usw., siehe docs/API.md). Das Programm (src-tauri) reicht jede Anfrage
//! aus dem Fenster an [`Api::handle`] weiter; der Testserver (bin/api-server.rs) tut dasselbe über HTTP.

pub mod error;
mod handlers;
mod log;
pub mod meta;
pub mod model;
pub mod paths;
pub mod platform;
mod projects;
pub mod util;

pub use error::{ApiError, ApiResult};

use serde_json::Value;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Instant;

/// Höchstens so groß darf eine Anfrage sein …
pub const MAX_BODY_BYTES: usize = 1024 * 1024;
/// … beim Import einer Sicherung
pub const MAX_IMPORT_BYTES: usize = 15 * 1024 * 1024;

pub struct Config {
    /// Ordner für dashboard.json, Sicherungen und Protokoll
    pub data_dir: PathBuf,
    /// Vorschlag für den ersten Scan-Ordner (Ersteinrichtung); None = keiner
    pub default_scan_root: Option<String>,
    /// Nur alte Version/Tests: Ordner des Dashboards selbst (kann sich nicht löschen)
    pub dash_dir: Option<String>,
}

/// Dialoge des Systems. Das Programm zeigt echte Dialoge, der Testserver keine.
pub trait Dialogs: Send + Sync {
    /// Ordner auswählen; None bei Abbruch.
    fn pick_folder(&self, initial: Option<&Path>, title: &str) -> Option<PathBuf>;
    /// Speichern unter; None bei Abbruch.
    fn save_file(&self, initial_dir: Option<&Path>, file_name: &str, title: &str) -> Option<PathBuf>;
}

/// Ohne Dialoge (Testserver): wirkt wie „Abbrechen“.
pub struct NoDialogs;

impl Dialogs for NoDialogs {
    fn pick_folder(&self, _: Option<&Path>, _: &str) -> Option<PathBuf> {
        None
    }
    fn save_file(&self, _: Option<&Path>, _: &str, _: &str) -> Option<PathBuf> {
        None
    }
}

/// Inhalt einer Anfrage
pub enum Body {
    None,
    /// schon gelesenes JSON (aus dem Fenster über Tauri)
    Json(Value),
    /// rohe Bytes (Testserver); werden erst im Endpunkt gelesen, wie früher
    Raw(Vec<u8>),
}

pub struct Request {
    pub method: String,
    /// Pfad ohne Abfrageteil, Prozent-Kodierung aufgelöst
    pub path: String,
    raw_query: String,
    pub body: Body,
}

impl Request {
    /// `url` darf einen Abfrageteil haben: `/api/projects?hidden=1`
    pub fn new(method: &str, url: &str, body: Body) -> Self {
        let (path, query) = match url.find('?') {
            Some(i) => (&url[..i], &url[i + 1..]),
            None => (url, ""),
        };
        Request {
            method: method.to_ascii_uppercase(),
            path: util::percent_decode(path, false),
            raw_query: query.to_string(),
            body,
        }
    }

    /// Get-QueryParam: erster Wert des Parameters ("" ohne Wert), None wenn er fehlt.
    pub fn query(&self, name: &str) -> Option<String> {
        for pair in self.raw_query.split('&').filter(|p| !p.is_empty()) {
            let mut kv = pair.splitn(2, '=');
            let k = util::percent_decode(kv.next().unwrap_or(""), true);
            if k == name {
                return Some(kv.next().map(|v| util::percent_decode(v, true)).unwrap_or_default());
            }
        }
        None
    }

    /// Read-JsonBody: JSON lesen; leerer Inhalt ergibt null.
    pub fn json(&self, max_bytes: usize) -> ApiResult<Value> {
        match &self.body {
            Body::None => Ok(Value::Null),
            Body::Json(v) => Ok(v.clone()),
            Body::Raw(bytes) => {
                if bytes.len() > max_bytes {
                    return Err(ApiError::new(413, "body_too_large", "Anfrage ist zu groß."));
                }
                let text = String::from_utf8_lossy(bytes);
                let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
                if text.trim().is_empty() {
                    return Ok(Value::Null);
                }
                serde_json::from_str(text).map_err(|_| ApiError::new(400, "invalid_json", "Ungültiges JSON."))
            }
        }
    }

    /// Read-JsonObject: wie `json`, muss aber ein Objekt sein.
    pub fn json_object(&self, max_bytes: usize) -> ApiResult<Value> {
        let v = self.json(max_bytes)?;
        if !v.is_object() {
            return Err(ApiError::new(400, "expected_object", "Es wird ein JSON-Objekt erwartet."));
        }
        Ok(v)
    }
}

pub struct Response {
    pub status: u16,
    pub body: Value,
}

impl Response {
    pub fn ok(body: Value) -> Self {
        Response { status: 200, body }
    }
    pub fn created(body: Value) -> Self {
        Response { status: 201, body }
    }
    pub fn is_error(&self) -> bool {
        self.status >= 400
    }
}

pub struct Api {
    cfg: Config,
    data_file: PathBuf,
    log: log::Logger,
    lm_cache: Mutex<HashMap<String, (projects::LastModified, Instant)>>,
    /// Ändernde Anfragen nacheinander (lesen – ändern – speichern)
    write_lock: Mutex<()>,
    dialogs: Box<dyn Dialogs>,
    /// Ordner, die bei „Zuletzt geändert“ nicht mitzählen (eigener Datenordner)
    excluded_full: Vec<String>,
}

impl Api {
    pub fn new(cfg: Config, dialogs: Box<dyn Dialogs>) -> Self {
        let _ = std::fs::create_dir_all(&cfg.data_dir);
        let data_file = cfg.data_dir.join("dashboard.json");
        let log = log::Logger::new(cfg.data_dir.join("server.log"));
        let mut excluded_full = vec![cfg.data_dir.to_string_lossy().trim_end_matches(['\\', '/']).to_string()];
        if let Some(d) = &cfg.dash_dir {
            excluded_full.push(paths::join(d, "_lokal"));
        }
        Api {
            cfg,
            data_file,
            log,
            lm_cache: Mutex::new(HashMap::new()),
            write_lock: Mutex::new(()),
            dialogs,
            excluded_full,
        }
    }

    pub fn log(&self, message: &str) {
        self.log.write(message);
    }

    /// Eine Anfrage beantworten. Fehler kommen als `{ error, code, params? }` mit HTTP-Status zurück.
    pub fn handle(&self, req: &Request) -> Response {
        match self.route(req) {
            Ok(r) => r,
            Err(e) if e.code == "internal" => {
                self.log(&format!("Fehler bei {} {}: {}", req.method, req.path, e.message));
                let public = ApiError::new(500, "internal", "Interner Fehler. Details stehen im Protokoll (server.log).");
                Response { status: 500, body: public.to_json() }
            }
            Err(e) => Response { status: e.status, body: e.to_json() },
        }
    }

    fn route(&self, req: &Request) -> ApiResult<Response> {
        let m = req.method.as_str();
        let p = req.path.as_str();
        let changes_data = matches!(
            (m, p),
            ("POST", "/api/projects")
                | ("PUT", "/api/project")
                | ("POST", "/api/project/delete")
                | ("POST", "/api/project/hide")
                | ("POST", "/api/manual")
                | ("POST", "/api/manual/remove")
                | ("POST", "/api/manual/relocate")
                | ("PUT", "/api/settings/scanroots")
                | ("PUT", "/api/settings/categories")
                | ("POST", "/api/import")
        );
        let _guard = if changes_data { Some(self.write_lock.lock().unwrap_or_else(|e| e.into_inner())) } else { None };
        match (m, p) {
            ("GET", "/api/ping") => Ok(Response::ok(serde_json::json!({ "app": "projectdeck" }))),
            ("POST", "/api/heartbeat") => Ok(Response::ok(serde_json::json!({ "ok": true }))),
            ("GET", "/api/projects") => self.get_projects(req),
            ("POST", "/api/projects") => self.create_project(req),
            ("PUT", "/api/project") => self.put_project(req),
            ("POST", "/api/project/delete") => self.delete_project(req),
            ("POST", "/api/project/hide") => self.hide_project(req),
            ("POST", "/api/manual") => self.add_manual(req),
            ("POST", "/api/manual/remove") => self.remove_manual(req),
            ("POST", "/api/manual/relocate") => self.relocate_manual(req),
            ("PUT", "/api/settings/scanroots") => self.put_scan_roots(req),
            ("PUT", "/api/settings/categories") => self.put_categories(req),
            ("POST", "/api/pick-folder") => self.pick_folder(req),
            ("GET", "/api/start-candidates") => self.start_candidates(req),
            ("GET", "/api/export") => self.export(),
            ("POST", "/api/export-file") => self.export_file(req),
            ("POST", "/api/import") => self.import(req),
            ("POST", "/api/open") => self.open(req),
            _ => Err(ApiError::new(404, "unknown_api", "Unbekannter API-Pfad.")),
        }
    }

    // ------------------------------------------------------------ Daten lesen/schreiben

    fn default_root(&self) -> Option<&str> {
        self.cfg.default_scan_root.as_deref()
    }

    /// Read-Model: dashboard.json lesen. Ist sie kaputt, wird sie als .bak-<Zeit> beiseitegelegt
    /// und es geht mit leeren Daten weiter.
    fn read_model(&self) -> model::Model {
        let parse = || -> Option<Result<model::Model, String>> {
            let bytes = std::fs::read(&self.data_file).ok()?;
            let text = String::from_utf8_lossy(&bytes);
            let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
            Some(
                serde_json::from_str::<Value>(text)
                    .map_err(|e| e.to_string())
                    .and_then(|v| model::Model::from_json(&v, self.default_root())),
            )
        };
        let mut parsed = parse();
        if matches!(parsed, Some(Err(_))) {
            // Lesende Anfragen laufen ohne Schreibsperre: Schreibt gerade eine andere Anfrage über den
            // Ersatzweg in save_model (Kopieren statt Umbenennen), ist die Datei kurz unvollständig.
            // Erst nach einem zweiten Versuch gilt sie als kaputt.
            std::thread::sleep(std::time::Duration::from_millis(100));
            parsed = parse();
        }
        let Some(parsed) = parsed else {
            return model::Model::empty(self.default_root());
        };
        match parsed {
            Ok(m) => m,
            Err(err) => {
                let mut backup = self.data_file.clone().into_os_string();
                backup.push(format!(".bak-{}", util::local_stamp(false)));
                match std::fs::rename(&self.data_file, &backup) {
                    Ok(()) => self.log(&format!(
                        "dashboard.json war fehlerhaft ({err}), gesichert als {}",
                        PathBuf::from(&backup).display()
                    )),
                    Err(e) => self.log(&format!("dashboard.json fehlerhaft und konnte nicht gesichert werden: {e}")),
                }
                model::Model::empty(self.default_root())
            }
        }
    }

    /// Save-Model: atomar über eine temporäre Datei.
    fn save_model(&self, model: &model::Model) -> ApiResult<()> {
        let json = serde_json::to_string_pretty(&model.doc()).map_err(ApiError::internal)?;
        let mut tmp = self.data_file.clone().into_os_string();
        tmp.push(".tmp");
        let tmp = PathBuf::from(tmp);
        std::fs::write(&tmp, json.as_bytes())?;
        if std::fs::rename(&tmp, &self.data_file).is_err() {
            // Ersatzweg, falls das Ersetzen z. B. durch einen Virenscanner blockiert wird
            std::fs::copy(&tmp, &self.data_file)?;
            let _ = std::fs::remove_file(&tmp);
        }
        Ok(())
    }
}
