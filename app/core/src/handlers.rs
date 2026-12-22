//! Die Endpunkte. Prüfungen, Reihenfolge und Fehlertexte entsprechen dem PowerShell-Server,
//! damit die Referenztests (tests/api-test.mjs) für beide gleich ausfallen.

use crate::error::{ApiError, ApiResult};
use crate::meta::{self, has_dotdot, is_rooted, resolve_start_file, start_key, start_target_exists, stored_meta, Start};
use crate::model::{find_in, Category, Model, MAX_CATEGORIES, MAX_MANUAL_PATHS, MAX_SCAN_ROOTS, PALETTE};
use crate::paths::{self, SEP};
use crate::platform;
use crate::projects::{entries, Entry};
use crate::util::{as_str, field, has_key, is_deadline, is_link_url, is_web_url, now_iso, one_line, ps_str, starts_with_ic, ulen};
use crate::{Api, Request, Response, MAX_BODY_BYTES, MAX_IMPORT_BYTES};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::path::Path;

static NULL: Value = Value::Null;

/// Heißen in der Seitenleiste schon so (Deutsch und Englisch)
const RESERVED_CATEGORIES: [&str; 4] = ["Alle", "Ohne Kategorie", "All", "No category"];

fn bad(code: &'static str, msg: &str) -> ApiError {
    ApiError::new(400, code, msg)
}

/// Alle Pfade der Sicherung haben die Schreibweise eines anderen Systems (z. B. Windows-Sicherung auf dem Mac)
fn from_other_system(data: &Value) -> bool {
    let mut all: Vec<&str> = Vec::new();
    if let Some(Value::Object(p)) = field(data, "projects") {
        all.extend(p.keys().map(String::as_str));
    }
    for key in ["scanRoots", "manualPaths", "hiddenPaths"] {
        if let Some(Value::Array(list)) = field(data, "settings").and_then(|s| field(s, key)) {
            all.extend(list.iter().filter_map(Value::as_str));
        }
    }
    all.iter().any(|p| paths::is_foreign(p)) && !all.iter().any(|p| paths::norm_or_none(p).is_some())
}

/// Mehr, als PUT /api/project annimmt
pub(crate) fn over_limits(m: &meta::Meta) -> bool {
    let title_len = |l: &Value| ulen(l.get("title").and_then(Value::as_str).unwrap_or(""));
    let text_len = |t: &Value| ulen(t.get("text").and_then(Value::as_str).unwrap_or(""));
    ulen(&m.notes) > 20000
        || ulen(&m.description) > 200
        || m.links.len() > 30
        || m.links.iter().any(|l| title_len(l) > 200)
        || m.todos.len() > 200
        || m.todos.iter().any(|t| text_len(t) > 300)
}

impl Api {
    /// Resolve-Project: Eintrag aus der aktuellen Projektliste (inkl. ausgeblendeter), sonst 404.
    /// So werden nie beliebige Pfade aus der Anfrage verwendet.
    pub(crate) fn resolve_project(&self, model: &Model, raw_id: Option<&Value>) -> ApiResult<Entry> {
        let Some(raw) = as_str(raw_id) else {
            return Err(bad("project_id_missing", "Projekt-ID fehlt."));
        };
        if paths::looks_like_id(raw) {
            if let Some(id) = paths::norm_or_none(raw).map(|id| self.follow_move(id)) {
                if let Some(e) = entries(model, true).entries.into_iter().find(|e| paths::same(&e.path, &id)) {
                    return Ok(e);
                }
            }
        }
        Err(ApiError::new(404, "project_not_found", "Projekt wurde nicht gefunden. Bitte „Aktualisieren“ klicken."))
    }

    // ------------------------------------------------------------ Projekte lesen

    pub(crate) fn get_projects(&self, req: &Request) -> ApiResult<Response> {
        let include_hidden = req.query("hidden").as_deref() == Some("1");
        let force = req.query("refresh").as_deref() == Some("1");
        let quick = req.query("quick").as_deref() == Some("1");
        // Umbenannte Ordner wiedererkennen, bevor die Liste entsteht
        self.sync_folders();
        let model = self.read_model()?;
        // Noch nie etwas gespeichert (oder Datei war kaputt): Fenster zeigt die Ersteinrichtung
        let first_run = !self.data_file.exists();
        let res = entries(&model, include_hidden);
        let list = self.project_views(&model, &res.entries, force, quick);
        let hidden_count = if include_hidden {
            res.entries.iter().filter(|e| e.hidden).count()
        } else {
            entries(&model, true).entries.iter().filter(|e| e.hidden).count()
        };
        let mut out = json!({
            "projects": list,
            "warnings": res.warnings,
            "warningItems": res.warning_items,
            "hiddenCount": hidden_count,
            "firstRun": first_run,
            "settings": model.settings_view(self.default_root()),
        });
        // Nur wenn es etwas zu melden gibt: beiseitegelegte kaputte Datei, umbenannte Ordner
        if first_run {
            if let Some(name) = self.backups("dashboard.json.bak-").into_iter().next() {
                out["brokenFile"] = Value::String(name);
            }
        }
        let moved = self.moved.lock().unwrap_or_else(|p| p.into_inner());
        if !moved.is_empty() {
            out["moved"] = moved.iter().map(|(from, to)| json!({ "from": from, "to": to })).collect();
        }
        Ok(Response::ok(out))
    }

    // ------------------------------------------------------------ Projekt anlegen

    pub(crate) fn create_project(&self, req: &Request) -> ApiResult<Response> {
        let body = req.json_object(MAX_BODY_BYTES)?;
        let raw_name = field(&body, "name");
        if raw_name.is_some() && as_str(raw_name).is_none() {
            return Err(bad("name_not_text", "Der Name muss Text sein."));
        }
        let name = ps_str(raw_name).trim().to_string();
        if let Some((code, text)) = paths::folder_name_problem(&name) {
            return Err(bad(code, text));
        }
        let mut model = self.read_model()?;
        if self.follow_renamed(&mut model) {
            self.save_model(&model)?;
        }
        if model.scan_roots.is_empty() {
            return Err(bad(
                "no_scan_root",
                "Es ist kein Scan-Ordner eingerichtet. Bitte zuerst in den Einstellungen einen hinzufügen.",
            ));
        }
        // Ziel-Scan-Ordner: angegeben (muss in der Liste stehen) oder der erste
        let mut root = model.scan_roots[0].clone();
        if let Some(raw_root) = as_str(field(&body, "root")).filter(|r| !r.is_empty()) {
            let idx = paths::norm_or_none(raw_root).and_then(|n| find_in(&model.scan_roots, &n));
            match idx {
                Some(i) => root = model.scan_roots[i].clone(),
                None => return Err(bad("scan_root_unknown", "Dieser Scan-Ordner ist nicht eingerichtet.")),
            }
        }
        if !paths::dir_exists(&root) {
            return Err(ApiError::new(404, "scan_root_unreachable", format!("Der Scan-Ordner »{root}« ist nicht erreichbar."))
                .with("path", root.clone()));
        }
        let full = paths::join(&root, &name);
        // Sicherheitsnetz: Der neue Ordner muss direkt im Scan-Ordner liegen
        let parent_ok = paths::normalize(&full)
            .and_then(|f| paths::parent(&f))
            .map(|p| paths::same(&p, root.trim_end_matches(SEP)) || paths::same(&p, &root))
            .unwrap_or(false);
        if !parent_ok {
            return Err(bad("name_invalid", "Ungültiger Projektname."));
        }
        if Path::new(&full).exists() {
            return Err(ApiError::new(409, "folder_exists", format!("Ein Ordner »{name}« existiert bereits in »{root}«."))
                .with("name", name.clone())
                .with("root", root.clone()));
        }
        // Von einem früheren Ordner gleichen Namens können noch Angaben da sein: nicht still übernehmen
        let old_data = model.project(&full).is_some() && !stored_meta(&model, &full).is_blank();
        let old_choice = ps_str(field(&body, "oldData"));
        if old_data && old_choice != "keep" && old_choice != "discard" {
            return Err(ApiError::new(409, "old_data", format!("Zu »{name}« gibt es noch Angaben von einem früheren Ordner."))
                .with("name", name));
        }
        if let Err(e) = std::fs::create_dir_all(&full) {
            self.log(&format!("Ordner konnte nicht angelegt werden ({full}): {e}"));
            return Err(ApiError::new(500, "create_failed", format!("Der Ordner konnte nicht angelegt werden: {e}"))
                .with("detail", e.to_string()));
        }
        self.log(&format!("Projekt angelegt: {full}"));
        if old_data && old_choice == "discard" {
            model.remove_project(&full);
            self.save_model(&model)?;
        }
        let entry = self.resolve_project(&model, Some(&Value::String(full)))?;
        Ok(Response::created(self.project_view(&model, &entry, true, false)))
    }

    // ------------------------------------------------------------ Metadaten speichern

    pub(crate) fn put_project(&self, req: &Request) -> ApiResult<Response> {
        let body = req.json_object(MAX_BODY_BYTES)?;
        let mut model = self.read_model()?;
        let entry = self.resolve_project(&model, field(&body, "id"))?;
        let id = entry.path.clone();
        let cur = stored_meta(&model, &id);
        let get = |k: &str| body.get(k).unwrap_or(&NULL);

        let mut status = cur.status.clone();
        if has_key(&body, "status") {
            status = ps_str(Some(get("status")));
            if !meta::VALID_STATUS.contains(&status.as_str()) {
                return Err(bad("invalid_status", "Ungültiger Status. Erlaubt: idee, aktiv, pausiert, fertig."));
            }
        }
        let mut priority = cur.priority.clone();
        if has_key(&body, "priority") {
            priority = ps_str(Some(get("priority")));
            if !meta::VALID_PRIORITY.contains(&priority.as_str()) {
                return Err(bad("invalid_priority", "Ungültige Priorität. Erlaubt: hoch, mittel, niedrig."));
            }
        }
        let mut deadline = cur.deadline.clone();
        if has_key(&body, "deadline") {
            let raw = match get("deadline") {
                Value::String(s) if s.is_empty() => Value::Null,
                v => v.clone(),
            };
            if !is_deadline(Some(&raw)) {
                return Err(bad("invalid_deadline", "Ungültige Deadline. Erwartet: null oder JJJJ-MM-TT."));
            }
            deadline = raw.as_str().map(String::from);
        }
        let mut notes = cur.notes.clone();
        if has_key(&body, "notes") {
            notes = match get("notes") {
                Value::Null => String::new(),
                Value::String(s) => s.clone(),
                _ => return Err(bad("notes_not_text", "Notizen müssen Text sein.")),
            };
            if ulen(&notes) > 20000 {
                return Err(bad("notes_too_long", "Notizen dürfen höchstens 20.000 Zeichen lang sein.").with("max", 20000));
            }
        }
        let mut description = cur.description.clone();
        if has_key(&body, "description") {
            description = match get("description") {
                Value::Null => String::new(),
                Value::String(s) => one_line(s),
                _ => return Err(bad("desc_not_text", "Die Beschreibung muss Text sein.")),
            };
            if ulen(&description) > 200 {
                return Err(bad("desc_too_long", "Die Beschreibung darf höchstens 200 Zeichen lang sein.").with("max", 200));
            }
        }
        let mut category = cur.category.clone();
        if has_key(&body, "category") {
            category = match get("category") {
                Value::Null => None,
                Value::String(s) if s.trim().is_empty() => None,
                Value::String(s) => match model.find_category(s) {
                    Some(c) => Some(c.name.clone()),
                    None => {
                        return Err(bad("category_unknown", &format!("Die Kategorie »{s}« gibt es nicht.")).with("name", s.clone()))
                    }
                },
                _ => return Err(bad("category_not_text", "Die Kategorie muss Text oder null sein.")),
            };
        }
        let mut links = cur.links.clone();
        if has_key(&body, "links") {
            let raw = match get("links") {
                Value::Null => Vec::new(),
                Value::Array(a) => a.clone(),
                _ => return Err(bad("links_not_list", "Links müssen eine Liste sein.")),
            };
            let mut clean = Vec::new();
            for l in &raw {
                if !l.is_object() {
                    return Err(bad("link_needs_fields", "Jeder Link braucht Titel und URL."));
                }
                let url = field(l, "url");
                let title = field(l, "title").map(Value::as_str).unwrap_or(Some(""));
                let (Some(url), Some(title)) = (as_str(url), title) else {
                    return Err(bad("link_fields_not_text", "Titel und URL müssen Text sein."));
                };
                let (url, title) = (url.trim(), title.trim());
                if !is_link_url(url) {
                    return Err(bad("link_invalid", &format!("Ungültige URL »{url}«. Erlaubt sind http://, https:// und file:."))
                        .with("url", url));
                }
                if ulen(title) > 200 {
                    return Err(bad("link_title_too_long", "Link-Titel dürfen höchstens 200 Zeichen lang sein.").with("max", 200));
                }
                clean.push(json!({ "title": title, "url": url }));
            }
            if clean.len() > 30 {
                return Err(bad("links_too_many", "Höchstens 30 Links pro Projekt.").with("max", 30));
            }
            links = clean;
        }
        let mut todos = cur.todos.clone();
        if has_key(&body, "todos") {
            let raw = match get("todos") {
                Value::Null => Vec::new(),
                Value::Array(a) => a.clone(),
                _ => return Err(bad("todos_not_list", "To-dos müssen eine Liste sein.")),
            };
            let invalid = || bad("todo_invalid", "Jedes To-do braucht einen Text und „done“ (true/false).");
            let mut clean = Vec::new();
            for t in &raw {
                if !t.is_object() {
                    return Err(invalid());
                }
                let text = field(t, "text");
                let done = field(t, "done").map(Value::as_bool).unwrap_or(Some(false));
                let (Some(text), Some(done)) = (as_str(text), done) else {
                    return Err(invalid());
                };
                let text = one_line(text);
                if text.is_empty() {
                    return Err(bad("todo_empty", "Ein To-do darf nicht leer sein."));
                }
                if ulen(&text) > 300 {
                    return Err(bad("todo_too_long", "Ein To-do darf höchstens 300 Zeichen lang sein.").with("max", 300));
                }
                let due = match field(t, "due") {
                    None | Some(Value::Null) => None,
                    Some(Value::String(s)) if s.is_empty() => None,
                    Some(d) if is_deadline(Some(d)) => d.as_str(),
                    Some(_) => return Err(bad("todo_due_invalid", "Ungültiges Datum bei einem To-do. Erwartet: null oder JJJJ-MM-TT.")),
                };
                clean.push(meta::todo_json(&text, done, due));
            }
            if clean.len() > 200 {
                return Err(bad("todos_too_many", "Höchstens 200 To-dos pro Projekt.").with("max", 200));
            }
            todos = clean;
        }
        let mut pinned = cur.pinned;
        if has_key(&body, "pinned") {
            pinned = match get("pinned") {
                Value::Bool(b) => *b,
                _ => return Err(bad("pinned_not_bool", "„pinned“ muss true oder false sein.")),
            };
        }
        let mut start = cur.start.clone();
        if has_key(&body, "start") {
            let new = self.parse_start(get("start"), &id)?;
            // Nur prüfen, wenn sich das Startziel geändert hat (sonst blockiert eine inzwischen
            // gelöschte Startdatei jedes Speichern)
            if start_key(&new) != start_key(&cur.start) {
                let mut new = new;
                if let Some(s) = new.as_mut().filter(|s| s.kind == "file") {
                    if entry.missing {
                        return Err(bad("start_project_missing", "Der Projektordner fehlt, eine Startdatei kann nicht geprüft werden."));
                    }
                    let outside = || bad("start_outside_project", "Startziel: Die Datei muss innerhalb des Projektordners liegen.");
                    let rel = s.value.clone();
                    if is_rooted(&rel) || rel.starts_with(SEP) || has_dotdot(&rel) {
                        return Err(outside());
                    }
                    let Some(full) = resolve_start_file(&id, &rel) else { return Err(outside()) };
                    if !start_target_exists(Path::new(&full)) {
                        return Err(bad("start_file_missing", &format!("Startziel: Die Datei »{rel}« gibt es im Projekt nicht."))
                            .with("file", rel.clone()));
                    }
                    s.value = full[id.trim_end_matches(SEP).len() + 1..].to_string();
                }
                start = new;
            }
        }

        let stored = meta::Meta {
            category,
            description,
            status,
            priority,
            deadline,
            notes,
            links,
            todos,
            pinned,
            start,
            updated_at: Value::String(now_iso()),
            folder_id: platform::folder_id(&id).or(cur.folder_id),
        };
        model.remove_project(&id);
        model.set_project(&id, stored.to_stored());
        self.save_model(&model)?;
        self.log(&format!("Gespeichert: {id}"));
        Ok(Response::ok(self.project_view(&model, &entry, false, false)))
    }

    /// Startziel aus der Anfrage lesen (ohne Dateiprüfung).
    fn parse_start(&self, raw: &Value, id: &str) -> ApiResult<Option<Start>> {
        if raw.is_null() {
            return Ok(None);
        }
        if !raw.is_object() {
            return Err(bad("start_format", "Startziel: ungültiges Format."));
        }
        let kind = ps_str(field(raw, "type"));
        let Some(value) = as_str(field(raw, "value")) else {
            return Err(bad("start_value_not_text", "Startziel: Wert muss Text sein."));
        };
        let value = value.trim();
        let kind_lc = kind.to_lowercase();
        if kind_lc == "none" || (kind_lc != "url" && kind_lc != "file" && value.is_empty()) {
            return Ok(None);
        }
        if kind_lc == "url" {
            if !is_web_url(value) {
                return Err(bad("start_url_invalid", "Startziel: Bitte eine Webadresse mit http:// oder https:// angeben."));
            }
            return Ok(Some(Start { kind: "url".into(), value: value.to_string() }));
        }
        if kind_lc == "file" {
            let mut v = meta::to_native_seps(value.trim_matches('"').trim());
            let dot_prefix = format!(".{SEP}");
            if let Some(rest) = v.strip_prefix(&dot_prefix) {
                v = rest.to_string();
            }
            // Unter Windows ist "\x" kein vollständiger Pfad (wie in server.ps1); unter macOS/Linux beginnt
            // jeder absolute Pfad mit "/"
            if is_rooted(&v) && !(cfg!(windows) && v.starts_with(SEP)) {
                // Absoluter Pfad: nur erlaubt, wenn er im Projektordner liegt -> relativ speichern
                let base = id.trim_end_matches(SEP);
                match paths::norm_or_none(&v) {
                    Some(abs) if paths::strictly_inside(&abs, base) => v = abs[base.len() + 1..].to_string(),
                    _ => return Err(bad("start_outside_project", "Startziel: Die Datei muss innerhalb des Projektordners liegen.")),
                }
            }
            if v.is_empty() {
                return Err(bad("start_file_required", "Startziel: Bitte eine Datei im Projekt angeben."));
            }
            return Ok(Some(Start { kind: "file".into(), value: v }));
        }
        Err(bad("start_type_invalid", "Startziel: Typ muss file, url oder none sein."))
    }

    // ------------------------------------------------------------ Löschen (Papierkorb)

    pub(crate) fn delete_project(&self, req: &Request) -> ApiResult<Response> {
        let body = req.json_object(MAX_BODY_BYTES)?;
        let model = self.read_model()?;
        let entry = self.resolve_project(&model, field(&body, "id"))?;
        let full = entry.path.clone();
        if entry.source != "scan" {
            return Err(ApiError::new(
                403,
                "delete_manual",
                "Manuell hinzugefügte Projekte werden nicht gelöscht, nur aus dem Dashboard entfernt.",
            ));
        }
        if self.cfg.dash_dir.as_deref().map(|d| paths::same(&full, d)).unwrap_or(false) {
            return Err(ApiError::new(403, "delete_self", "Das Dashboard kann sich nicht selbst löschen."));
        }
        // Sicherheitsnetz: Der Ordner muss direkt in einem eingerichteten Scan-Ordner liegen
        let in_root = paths::parent(&full).and_then(|p| find_in(&model.scan_roots, &p)).is_some();
        if !in_root {
            return Err(bad("project_invalid", "Ungültiges Projekt."));
        }
        if !paths::dir_exists(&full) {
            return Err(ApiError::new(404, "folder_gone", "Der Ordner existiert nicht mehr."));
        }
        // Löschschutz: persönliche Ordner (Dokumente, Desktop …) und Ordner, in denen ein Scan-Ordner oder die
        // eigenen Daten liegen
        let data_dir = paths::norm_or_none(&self.cfg.data_dir.to_string_lossy());
        if paths::is_protected(&full)
            || model.scan_roots.iter().any(|r| paths::inside(r, &full))
            || data_dir.is_some_and(|d| paths::inside(&d, &full))
        {
            return Err(ApiError::new(
                403,
                "delete_protected",
                "Dieser Ordner ist geschützt: Er enthält persönliche Dateien, Systemdateien oder einen anderen Scan-Ordner. Bei Bedarf bitte selbst im Explorer löschen.",
            ));
        }
        let name = paths::leaf(&full);

        // 1. Passt der Ordner in den Papierkorb? Sonst würde Windows ihn ohne Rückfrage endgültig löschen.
        let size = if cfg!(windows) { platform::folder_size(&full) } else { 0 };
        if cfg!(windows) {
            let limit = platform::recycle_bin_limit(&full);
            if limit == Some(0) {
                return Err(ApiError::new(
                    409,
                    "recycle_off",
                    "Dieses Laufwerk hat keinen Papierkorb (ausgeschaltet, USB-Stick oder Netzlaufwerk). Bitte den Ordner selbst im Explorer löschen.",
                ));
            }
            const GB: u64 = 1024 * 1024 * 1024;
            let too_big = match limit {
                Some(l) => size >= l,
                None => size > GB,
            };
            if too_big {
                let gb = (size as f64 / GB as f64 * 10.0).round() / 10.0;
                return Err(ApiError::new(
                    409,
                    "recycle_too_big",
                    format!("Der Ordner ist zu groß für den Papierkorb ({gb} GB). Bitte selbst im Explorer löschen."),
                )
                .with("gb", gb));
            }
        }

        // 2. Wird der Ordner gerade benutzt? Probeweise umbenennen und zurück.
        let probe = format!("{full}.__pruefung");
        // Unter macOS/Linux würde rename einen vorhandenen leeren Ordner gleichen Namens still ersetzen
        if Path::new(&probe).exists() || std::fs::rename(&full, &probe).is_err() {
            return Err(ApiError::new(
                409,
                "folder_in_use",
                "Der Ordner oder eine Datei darin ist gerade geöffnet (z. B. in VS Code oder im Explorer). Bitte schließen und erneut versuchen.",
            ));
        }
        let mut restored = false;
        for _ in 0..10 {
            if std::fs::rename(&probe, &full).is_ok() {
                restored = true;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(200));
        }
        if !restored {
            self.log(&format!("WARNUNG: {probe} konnte nicht zurückbenannt werden"));
            let n = format!("{name}.__pruefung");
            return Err(ApiError::new(
                500,
                "delete_probe_failed",
                format!("Interner Fehler: Der Ordner heißt jetzt »{n}«. Bitte im Explorer zurückbenennen."),
            )
            .with("name", n));
        }

        // 3. In den Papierkorb verschieben
        if let Err(e) = platform::move_to_trash(&full) {
            self.log(&format!("Löschen fehlgeschlagen ({full}): {e}"));
            return Err(ApiError::new(500, "delete_failed", format!("Der Ordner konnte nicht in den Papierkorb verschoben werden: {e}"))
                .with("detail", e));
        }
        if Path::new(&full).exists() {
            return Err(ApiError::new(500, "delete_still_there", "Der Ordner ist noch vorhanden. Bitte im Explorer prüfen."));
        }

        // 4. Dashboard-Daten des Projekts entfernen
        let mut model = self.read_model()?;
        model.remove_project(&full);
        if let Some(i) = find_in(&model.hidden_paths, &full) {
            model.hidden_paths.remove(i);
        }
        self.save_model(&model)?;
        self.forget_last_modified(Some(&full));
        self.log(&format!("Projekt gelöscht (Papierkorb): {full}, {:.1} MB", size as f64 / 1048576.0));
        Ok(Response::ok(json!({ "ok": true, "id": full })))
    }

    // ------------------------------------------------------------ Ausblenden

    pub(crate) fn hide_project(&self, req: &Request) -> ApiResult<Response> {
        let body = req.json_object(MAX_BODY_BYTES)?;
        let mut model = self.read_model()?;
        let mut entry = self.resolve_project(&model, field(&body, "id"))?;
        let Some(hide) = field(&body, "hidden").and_then(Value::as_bool) else {
            return Err(bad("hidden_not_bool", "„hidden“ muss true oder false sein."));
        };
        let i = find_in(&model.hidden_paths, &entry.path);
        match (hide, i) {
            (true, None) => model.hidden_paths.push(entry.path.clone()),
            (false, Some(i)) => {
                model.hidden_paths.remove(i);
            }
            _ => {}
        }
        self.save_model(&model)?;
        self.log(&format!("{}: {}", if hide { "Ausgeblendet" } else { "Eingeblendet" }, entry.path));
        entry.hidden = hide;
        Ok(Response::ok(self.project_view(&model, &entry, false, false)))
    }

    // ------------------------------------------------------------ Manuelle Projekte

    pub(crate) fn add_manual(&self, req: &Request) -> ApiResult<Response> {
        let body = req.json_object(MAX_BODY_BYTES)?;
        let mut model = self.read_model()?;
        let path = paths::check_new_folder(&ps_str(field(&body, "path")))?;

        if let Some(e) = entries(&model, true).entries.into_iter().find(|e| paths::same(&e.path, &path)) {
            let place = if e.source == "scan" { " (über den Scan-Ordner)" } else { "" };
            let extra = if e.hidden { " Es ist ausgeblendet; „Ausgeblendete anzeigen“ zeigt es wieder." } else { "" };
            return Err(ApiError::new(409, "already_in_dashboard", format!("Dieser Ordner ist schon im Dashboard{place}.{extra}"))
                .with("via", e.source)
                .with("hidden", e.hidden));
        }
        if model.manual_paths.len() >= MAX_MANUAL_PATHS {
            return Err(bad("manual_max", &format!("Höchstens {MAX_MANUAL_PATHS} manuelle Projekte.")).with("max", MAX_MANUAL_PATHS));
        }
        // Optionale Startwerte: Kategorie und Beschreibung
        let mut cat = None;
        if let Some(raw) = as_str(field(&body, "category")).filter(|c| !c.trim().is_empty()) {
            match model.find_category(raw) {
                Some(c) => cat = Some(c.name.clone()),
                None => {
                    return Err(bad("category_unknown", &format!("Die Kategorie »{raw}« gibt es nicht.")).with("name", raw))
                }
            }
        }
        let mut desc = String::new();
        if let Some(d) = field(&body, "description") {
            let Some(d) = d.as_str() else {
                return Err(bad("desc_not_text", "Die Beschreibung muss Text sein."));
            };
            desc = one_line(d);
            if ulen(&desc) > 200 {
                return Err(bad("desc_too_long", "Die Beschreibung darf höchstens 200 Zeichen lang sein.").with("max", 200));
            }
        }

        model.manual_paths.push(path.clone());
        if cat.is_some() || !desc.is_empty() {
            // Vorhandene (verwaiste) Metadaten weiterverwenden, nur die angegebenen Felder setzen
            let mut m = stored_meta(&model, &path);
            if cat.is_some() {
                m.category = cat;
            }
            if !desc.is_empty() {
                m.description = desc;
            }
            m.updated_at = Value::String(now_iso());
            m.folder_id = platform::folder_id(&path).or(m.folder_id);
            model.set_project(&path, m.to_stored());
        }
        self.save_model(&model)?;
        self.log(&format!("Manuelles Projekt hinzugefügt: {path}"));
        let entry = self.resolve_project(&model, Some(&Value::String(path)))?;
        Ok(Response::created(self.project_view(&model, &entry, true, false)))
    }

    pub(crate) fn remove_manual(&self, req: &Request) -> ApiResult<Response> {
        let body = req.json_object(MAX_BODY_BYTES)?;
        let mut model = self.read_model()?;
        let entry = self.resolve_project(&model, field(&body, "id"))?;
        if entry.source != "manual" {
            return Err(bad(
                "remove_not_manual",
                "Nur manuell hinzugefügte Projekte können aus dem Dashboard entfernt werden. Projekte aus Scan-Ordnern lassen sich ausblenden.",
            ));
        }
        if let Some(i) = find_in(&model.manual_paths, &entry.path) {
            model.manual_paths.remove(i);
        }
        if let Some(i) = find_in(&model.hidden_paths, &entry.path) {
            model.hidden_paths.remove(i);
        }
        // Metadaten bleiben gespeichert (wie bei verschwundenen Ordnern), der Ordner selbst wird nicht angefasst
        self.save_model(&model)?;
        self.log(&format!("Aus Dashboard entfernt (Ordner bleibt): {}", entry.path));
        Ok(Response::ok(json!({ "ok": true, "id": entry.path })))
    }

    pub(crate) fn relocate_manual(&self, req: &Request) -> ApiResult<Response> {
        let body = req.json_object(MAX_BODY_BYTES)?;
        let mut model = self.read_model()?;
        let entry = self.resolve_project(&model, field(&body, "id"))?;
        if entry.source != "manual" {
            return Err(bad("relocate_not_manual", "Nur bei manuell hinzugefügten Projekten lässt sich der Pfad ändern."));
        }
        let new_path = paths::check_new_folder(&ps_str(field(&body, "path")))?;
        if paths::same(&new_path, &entry.path) {
            return Err(bad("relocate_same", "Das ist derselbe Pfad."));
        }
        if entries(&model, true).entries.iter().any(|e| paths::same(&e.path, &new_path)) {
            return Err(ApiError::new(409, "relocate_exists", "Dieser Ordner ist schon im Dashboard."));
        }
        let old = entry.path.clone();
        if let Some(i) = find_in(&model.manual_paths, &old) {
            model.manual_paths[i] = new_path.clone();
        }
        if let Some(i) = find_in(&model.hidden_paths, &old) {
            model.hidden_paths[i] = new_path.clone();
        }
        // Metadaten mitnehmen
        if let Some(m) = model.remove_project(&old) {
            model.set_project(&new_path, m);
        }
        self.save_model(&model)?;
        self.log(&format!("Pfad geändert: {old} -> {new_path}"));
        let entry = self.resolve_project(&model, Some(&Value::String(new_path)))?;
        Ok(Response::ok(self.project_view(&model, &entry, true, false)))
    }

    // ------------------------------------------------------------ Einstellungen

    pub(crate) fn put_scan_roots(&self, req: &Request) -> ApiResult<Response> {
        let body = req.json_object(MAX_BODY_BYTES)?;
        let Some(Value::Array(raw)) = field(&body, "scanRoots") else {
            return Err(bad("scanroots_not_list", "„scanRoots“ muss eine Liste sein."));
        };
        let mut model = self.read_model()?;
        let mut new: Vec<String> = Vec::new();
        for r in raw {
            let Some(r) = r.as_str() else {
                return Err(bad("scanroot_not_path", "Jeder Scan-Ordner muss ein Pfad sein."));
            };
            let existing = paths::norm_or_none(r.trim().trim_matches('"')).and_then(|n| find_in(&model.scan_roots, &n));
            // Bereits eingerichtet: behalten, auch wenn das Laufwerk gerade fehlt
            let path = match existing {
                Some(i) => model.scan_roots[i].clone(),
                None => paths::check_new_folder(r)?,
            };
            if find_in(&new, &path).is_some() {
                return Err(ApiError::new(409, "scanroot_duplicate", format!("Der Scan-Ordner »{path}« ist bereits enthalten."))
                    .with("path", path));
            }
            new.push(path);
        }
        if new.len() > MAX_SCAN_ROOTS {
            return Err(bad("scanroots_max", &format!("Höchstens {MAX_SCAN_ROOTS} Scan-Ordner.")).with("max", MAX_SCAN_ROOTS));
        }
        self.log(&format!("Scan-Ordner gesetzt: {}", new.join("; ")));
        model.scan_roots = new;
        self.save_model(&model)?;
        Ok(Response::ok(json!({ "settings": model.settings_view(self.default_root()) })))
    }

    /// Body: { categories: [ { name, color, from? } ] } – vollständige neue Liste.
    /// from = bisheriger Name (Umbenennen). Nicht mehr enthaltene Kategorien werden gelöscht,
    /// betroffene Projekte bekommen dann „Ohne Kategorie“.
    pub(crate) fn put_categories(&self, req: &Request) -> ApiResult<Response> {
        let body = req.json_object(MAX_BODY_BYTES)?;
        let Some(Value::Array(raw)) = field(&body, "categories") else {
            return Err(bad("categories_not_list", "„categories“ muss eine Liste sein."));
        };
        let mut model = self.read_model()?;
        let mut new_list: Vec<Category> = Vec::new();
        // alter Name (klein) -> neuer Name (None = gelöscht)
        let mut map: HashMap<String, Option<String>> =
            model.categories.iter().map(|c| (c.name.to_lowercase(), None)).collect();

        for c in raw {
            if !c.is_object() {
                return Err(bad("category_needs_fields", "Jede Kategorie braucht Name und Farbe."));
            }
            let Some(name) = as_str(field(c, "name")) else {
                return Err(bad("category_name_not_text", "Der Kategoriename muss Text sein."));
            };
            let name = one_line(name);
            if name.is_empty() || ulen(&name) > 40 {
                return Err(bad("category_name_length", "Kategorienamen müssen 1 bis 40 Zeichen lang sein.").with("max", 40));
            }
            if RESERVED_CATEGORIES.iter().any(|r| crate::util::eq_ic(&name, r)) {
                return Err(bad("category_reserved", &format!("Der Name »{name}« ist reserviert.")).with("name", name));
            }
            if new_list.iter().any(|x| crate::util::eq_ic(&x.name, &name)) {
                return Err(ApiError::new(409, "category_exists", format!("Die Kategorie »{name}« gibt es schon.")).with("name", name));
            }
            let color = as_str(field(c, "color")).map(str::to_lowercase);
            let Some(color) = color.filter(|col| PALETTE.contains(&col.as_str())) else {
                return Err(bad("category_color_invalid", "Bitte eine Farbe aus der Palette wählen."));
            };
            let old_name = match as_str(field(c, "from")).filter(|f| !f.is_empty()) {
                Some(from) => model.find_category(from).map(|o| o.name.clone()),
                None => model.find_category(&name).map(|o| o.name.clone()),
            };
            if let Some(o) = old_name {
                map.insert(o.to_lowercase(), Some(name.clone()));
            }
            new_list.push(Category { name, color });
        }
        if new_list.len() > MAX_CATEGORIES {
            return Err(bad("categories_max", &format!("Höchstens {MAX_CATEGORIES} Kategorien.")).with("max", MAX_CATEGORIES));
        }

        // Projekte anpassen: umbenannte übernehmen, gelöschte auf null
        let mut changed = 0;
        for (_, e) in model.projects.iter_mut() {
            let cat = ps_str(field(e, "category"));
            if cat.is_empty() {
                continue;
            }
            let target = map.get(&cat.to_lowercase()).cloned().flatten();
            if target.as_deref() != Some(cat.as_str()) {
                if let Value::Object(m) = e {
                    m.insert("category".into(), target.map(Value::String).unwrap_or(Value::Null));
                }
                changed += 1;
            }
        }
        model.categories = new_list;
        self.save_model(&model)?;
        self.log(&format!("Kategorien gespeichert ({}), {changed} Projekte angepasst", model.categories.len()));
        Ok(Response::ok(json!({ "settings": model.settings_view(self.default_root()), "changedProjects": changed })))
    }

    // ------------------------------------------------------------ Ordnerauswahl

    pub(crate) fn pick_folder(&self, req: &Request) -> ApiResult<Response> {
        let body = req.json(MAX_BODY_BYTES)?;
        let raw = ps_str(field(&body, "initial"));
        let mut initial = paths::norm_or_none(raw.trim().trim_matches('"')).filter(|p| paths::dir_exists(p));
        if initial.is_none() {
            let model = self.read_model()?;
            initial = model.scan_roots.first().cloned().or_else(|| self.default_root().map(String::from));
        }
        let picked = self.dialogs.pick_folder(initial.as_deref().map(Path::new), "Projektordner auswählen");
        let path = picked.and_then(|p| paths::norm_or_none(&p.to_string_lossy()));
        Ok(Response::ok(json!({ "path": path })))
    }

    // ------------------------------------------------------------ Export / Import

    fn export_doc(&self) -> ApiResult<Value> {
        Ok(json!({ "app": "projectdeck", "exportedAt": now_iso(), "data": self.read_model()?.doc() }))
    }

    pub(crate) fn export(&self) -> ApiResult<Response> {
        Ok(Response::ok(self.export_doc()?))
    }

    /// Nur im Programm: Sicherung über „Speichern unter“ ablegen (Downloads gehen im Fenster nicht zuverlässig).
    /// Body: { name } = vorgeschlagener Dateiname. Antwort: { path } bzw. { path: null } bei Abbruch.
    pub(crate) fn export_file(&self, req: &Request) -> ApiResult<Response> {
        let body = req.json(MAX_BODY_BYTES)?;
        let name = as_str(field(&body, "name"))
            .filter(|n| paths::folder_name_problem(n).is_none() && n.ends_with(".json"))
            .unwrap_or("projectdeck.json")
            .to_string();
        let Some(target) = self.dialogs.save_file(None, &name, "Sicherung speichern") else {
            return Ok(Response::ok(json!({ "path": null })));
        };
        let text = serde_json::to_string_pretty(&self.export_doc()?).map_err(ApiError::internal)?;
        std::fs::write(&target, text.as_bytes())?;
        let shown = target.to_string_lossy().into_owned();
        self.log(&format!("Sicherung exportiert: {shown}"));
        Ok(Response::ok(json!({ "path": shown })))
    }

    /// Body: eine Export-Datei ({ app, data }) oder der Inhalt einer dashboard.json ({ version, settings, projects }).
    /// Ersetzt alle Daten; die bisherige Datei bleibt als dashboard.json.vor-import-<Zeit> liegen.
    pub(crate) fn import(&self, req: &Request) -> ApiResult<Response> {
        let body = req.json_object(MAX_IMPORT_BYTES)?;
        let invalid = || bad("import_invalid", "Die Datei enthält keine Dashboard-Daten.");
        let mut data = &body;
        if has_key(&body, "app") {
            // "projekt-dashboard": Sicherungen aus der Zeit vor der Umbenennung
            let app = ps_str(body.get("app"));
            if app != "projectdeck" && app != "projekt-dashboard" {
                return Err(bad("import_wrong_app", "Die Datei stammt nicht aus ProjectDeck."));
            }
            data = body.get("data").unwrap_or(&NULL);
        }
        if !data.is_object() || !(has_key(data, "settings") || has_key(data, "projects")) {
            return Err(invalid());
        }
        match field(data, "version") {
            None => {}
            Some(Value::Number(n)) => {
                let v = n.as_f64().unwrap_or(0.0);
                if v > crate::model::DATA_VERSION as f64 {
                    return Err(bad("import_too_new", "Die Datei stammt aus einer neueren Version des Dashboards.")
                        .with("version", v.round() as i64));
                }
            }
            Some(_) => return Err(invalid()),
        }
        if from_other_system(data) {
            return Err(bad(
                "import_other_system",
                "Die Sicherung stammt von einem anderen Betriebssystem. Ihre Ordnerpfade gibt es hier nicht, deshalb wurde nichts geändert.",
            ));
        }
        let mut model = Model::from_json(data, self.default_root()).map_err(|_| invalid())?;
        // Über den Grenzen von PUT /api/project ließe sich das Projekt danach nicht mehr speichern
        if let Some((path, _)) = model.projects.iter().find(|(p, _)| over_limits(&stored_meta(&model, p))) {
            return Err(bad("import_limits", &format!("Die Angaben zu »{path}« sind zu umfangreich. Es wurde nichts geändert."))
                .with("path", path.clone()));
        }
        // Nur bekannte Felder übernehmen; ungültige Werte ersetzt das Lesen später durch Standardwerte
        const KNOWN: [&str; 12] = [
            "category", "description", "status", "priority", "deadline", "notes", "links", "todos", "pinned", "start", "updatedAt",
            "folderId",
        ];
        for (_, v) in model.projects.iter_mut() {
            let mut clean = Map::new();
            for k in KNOWN {
                if let Some(x) = v.get(k) {
                    clean.insert(k.to_string(), x.clone());
                }
            }
            *v = Value::Object(clean);
        }

        let mut backup = None;
        if self.data_file.exists() {
            let name = format!("dashboard.json.vor-import-{}", crate::util::local_stamp(true));
            std::fs::copy(&self.data_file, self.cfg.data_dir.join(&name))?;
            self.prune_backups("dashboard.json.vor-import-", 5);
            backup = Some(name);
        }
        self.save_model(&model)?;
        self.forget_last_modified(None);
        self.log(&format!(
            "Daten importiert: {} Projekteinträge{}",
            model.projects.len(),
            backup.as_ref().map(|b| format!(", vorher gesichert als {b}")).unwrap_or_default()
        ));
        Ok(Response::ok(json!({ "ok": true, "projects": model.projects.len(), "backup": backup })))
    }

    // ------------------------------------------------------------ Startkandidaten

    pub(crate) fn start_candidates(&self, req: &Request) -> ApiResult<Response> {
        let model = self.read_model()?;
        let id = req.query("id").map(Value::String);
        let entry = self.resolve_project(&model, id.as_ref())?;
        let mut list: Vec<String> = Vec::new();
        if !entry.missing {
            for sub in ["", "scripts", "bin"] {
                let dir = if sub.is_empty() { entry.path.clone() } else { paths::join(&entry.path, sub) };
                let Ok(rd) = std::fs::read_dir(&dir) else { continue };
                let mut files: Vec<String> = rd
                    .flatten()
                    .filter(|e| {
                        let p = e.path();
                        // macOS: Programme (.app) sind Ordner
                        p.is_file() || (cfg!(target_os = "macos") && p.is_dir())
                    })
                    .map(|e| (e.file_name().to_string_lossy().into_owned(), e.path()))
                    .filter(|(n, p)| platform::is_start_candidate(n, p))
                    .map(|(n, _)| if sub.is_empty() { n } else { format!("{sub}{SEP}{n}") })
                    .collect();
                files.sort_by_key(|a| a.to_lowercase());
                for f in files {
                    if list.len() < 20 {
                        list.push(f);
                    }
                }
            }
        }
        Ok(Response::ok(json!({ "candidates": list })))
    }

    // ------------------------------------------------------------ Öffnen / Starten

    /// Nur im Programm: Ordner mit dashboard.json, Sicherungen und Protokoll öffnen.
    pub(crate) fn open_data_dir(&self) -> ApiResult<Response> {
        platform::open_folder(&self.cfg.data_dir.to_string_lossy())?;
        Ok(Response::ok(json!({ "ok": true })))
    }

    pub(crate) fn open(&self, req: &Request) -> ApiResult<Response> {
        let body = req.json_object(MAX_BODY_BYTES)?;
        let model = self.read_model()?;
        let entry = self.resolve_project(&model, field(&body, "id"))?;
        let path = entry.path.clone();
        let target = ps_str(field(&body, "target")).to_lowercase();
        if entry.missing && target != "link" {
            return Err(ApiError::new(404, "open_folder_missing", format!("Der Ordner wurde nicht gefunden: {path}"))
                .with("path", path.clone()));
        }
        let failed = |e: std::io::Error| ApiError::internal(format!("Öffnen fehlgeschlagen ({target}): {e}"));
        match target.as_str() {
            "folder" => platform::open_folder(&path).map_err(failed)?,
            "vscode" => {
                let Some(code) = platform::find_vscode() else {
                    return Err(ApiError::new(404, "vscode_not_found", "VS Code wurde nicht gefunden. Bitte VS Code installieren."));
                };
                platform::open_in_vscode(&code, &path).map_err(failed)?;
            }
            "link" => {
                // Nur Links öffnen, die im Projekt gespeichert sind – nie beliebige URLs
                let url = ps_str(field(&body, "url"));
                let m = stored_meta(&model, &path);
                if !m.links.iter().any(|l| l.get("url").and_then(Value::as_str) == Some(url.as_str())) {
                    return Err(bad("link_unknown", "Dieser Link ist im Projekt nicht gespeichert."));
                }
                if starts_with_ic(&url, "file:") {
                    let local = platform::file_url_to_path(&url);
                    if !Path::new(&local).exists() {
                        return Err(ApiError::new(404, "link_path_missing", format!("Pfad nicht gefunden: {local}")).with("path", local));
                    }
                    platform::open_folder(&local).map_err(failed)?;
                } else {
                    platform::open_url(&url).map_err(failed)?;
                }
            }
            "start" => {
                // Nur das gespeicherte Startziel ausführen – nie einen Pfad aus der Anfrage
                let Some(start) = stored_meta(&model, &path).start else {
                    return Err(bad("start_none", "Für dieses Projekt ist kein Startziel eingestellt."));
                };
                if start.kind == "url" {
                    if !is_web_url(&start.value) {
                        return Err(bad("start_url_stored_invalid", "Die gespeicherte Webadresse ist ungültig."));
                    }
                    platform::open_url(&start.value).map_err(failed)?;
                } else {
                    let Some(file) = resolve_start_file(&path, &start.value) else {
                        return Err(bad("start_file_outside", "Die Startdatei liegt nicht im Projektordner."));
                    };
                    if !start_target_exists(Path::new(&file)) {
                        return Err(ApiError::new(404, "start_file_gone", format!("Die Startdatei »{}« gibt es nicht mehr.", start.value))
                            .with("file", start.value.clone()));
                    }
                    platform::run_start_file(&path, &file).map_err(failed)?;
                }
            }
            _ => return Err(bad("open_target_unknown", "Unbekanntes Ziel. Erlaubt: folder, vscode, link, start.")),
        }
        self.log(&format!("Geöffnet ({target}): {path}"));
        Ok(Response::ok(json!({ "ok": true })))
    }
}
