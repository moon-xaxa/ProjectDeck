//! Umbenannte und verschobene Ordner. Angaben hängen am Pfad des Ordners; damit sie eine Umbenennung
//! überstehen, merkt sich jedes Projekt zusätzlich die Kennung seines Ordners (platform::folder_id).
//! Was sich so nicht wiederfindet (anderes Laufwerk, FAT/exFAT), listet `GET /api/orphans` zum Zuordnen auf.

use crate::error::{ApiError, ApiResult};
use crate::handlers::over_limits;
use crate::meta::{stored_meta, Meta, VALID_PRIORITY, VALID_STATUS};
use crate::model::{find_in, Model};
use crate::util::{as_str, field, now_iso};
use crate::{paths, platform, projects, Api, Request, Response, MAX_BODY_BYTES};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

/// Gibt es die Ordner? Fehlt schon der übergeordnete (z. B. Netzlaufwerk weg), nicht jeden einzeln anfragen.
#[derive(Default)]
struct Existing {
    parents: HashMap<String, bool>,
}

impl Existing {
    fn parent(&mut self, path: &str) -> bool {
        let Some(up) = paths::parent(path) else { return true };
        *self.parents.entry(paths::key(&up)).or_insert_with(|| paths::dir_exists(&up))
    }
    fn dir(&mut self, path: &str) -> bool {
        self.parent(path) && paths::dir_exists(path)
    }
}

struct Orphan {
    path: String,
    meta: Meta,
    /// Der übergeordnete Ordner ist da, nur dieser fehlt (sonst ist vielleicht nur ein Laufwerk abgezogen)
    parent_exists: bool,
}

impl Api {
    /// Neuer Pfad, falls der Ordner seit dem Start wiedererkannt wurde (die Oberfläche kennt evtl. noch den alten).
    pub(crate) fn follow_move(&self, id: String) -> String {
        let moved = self.moved.lock().unwrap_or_else(|p| p.into_inner());
        // Der Reihe nach: A -> B, später B -> C
        moved.iter().fold(id, |id, (from, to)| if paths::same(&id, from) && !paths::dir_exists(&id) { to.clone() } else { id })
    }

    /// Kennungen auffrischen und umbenannte Ordner übernehmen; speichert nur, wenn sich etwas ändert.
    pub(crate) fn sync_folders(&self) {
        // Speichert gerade jemand, eben beim nächsten Laden
        let Ok(_guard) = self.write_lock.try_lock() else { return };
        // Einen Lesefehler meldet die Anfrage selbst
        let Ok(mut model) = self.read_model() else { return };
        if self.follow_renamed(&mut model) {
            if let Err(e) = self.save_model(&model) {
                self.log(&format!("Ordner-Kennungen nicht gespeichert: {e}"));
            }
        }
    }

    /// Wie `sync_folders`, aber auf einem schon gelesenen Modell (Schreibsperre hält der Aufrufer).
    /// true, wenn sich etwas geändert hat.
    pub(crate) fn follow_renamed(&self, model: &mut Model) -> bool {
        let mut changed = false;
        let mut existing = Existing::default();
        let mut lost: Vec<(String, String)> = Vec::new(); // (Pfad, Kennung)
        for (path, v) in model.projects.iter_mut() {
            let old = as_str(field(v, "folderId")).map(String::from);
            if existing.dir(path) {
                if let (Some(id), Value::Object(m)) = (platform::folder_id(path), v) {
                    if old.as_deref() != Some(id.as_str()) {
                        m.insert("folderId".into(), Value::String(id));
                        changed = true;
                    }
                }
            } else if let Some(id) = old {
                lost.push((path.clone(), id));
            }
        }
        if lost.is_empty() {
            return changed;
        }
        // Nur Ordner ohne eigene Angaben kommen infrage
        let found: HashMap<String, String> = projects::entries(model, true)
            .entries
            .into_iter()
            .filter(|e| e.source == "scan" && model.project(&e.path).is_none())
            .filter_map(|e| platform::folder_id(&e.path).map(|id| (id, e.path)))
            .collect();
        for (old, id) in lost {
            let Some(new) = found.get(&id) else { continue };
            let Some(data) = model.remove_project(&old) else { continue };
            model.set_project(new, data);
            if let Some(i) = find_in(&model.hidden_paths, &old) {
                model.hidden_paths[i] = new.clone();
            }
            // War einzeln hinzugefügt und liegt jetzt in einem Scan-Ordner
            if let Some(i) = find_in(&model.manual_paths, &old) {
                model.manual_paths.remove(i);
            }
            self.log(&format!("Umbenannten Ordner erkannt: {old} -> {new}"));
            self.moved.lock().unwrap_or_else(|p| p.into_inner()).push((old, new.clone()));
            changed = true;
        }
        changed
    }

    // ------------------------------------------------------------ Angaben ohne Ordner

    /// Gespeicherte Angaben, deren Ordner es nicht mehr gibt. Nicht dabei: Projekte, die noch als Karte zu sehen
    /// sind, und Ordner, die nur nicht mehr in einem Scan-Ordner liegen.
    fn orphans(&self, model: &Model) -> Vec<Orphan> {
        let shown: HashSet<String> = projects::entries(model, true).entries.iter().map(|e| paths::key(&e.path)).collect();
        let mut existing = Existing::default();
        let mut out = Vec::new();
        for (path, _) in &model.projects {
            if shown.contains(&paths::key(path)) || existing.dir(path) {
                continue;
            }
            let meta = stored_meta(model, path);
            if !meta.is_blank() {
                out.push(Orphan { path: path.clone(), meta, parent_exists: existing.parent(path) });
            }
        }
        out.sort_by_key(|o| paths::leaf(&o.path).to_lowercase());
        out
    }

    fn find_orphan(&self, model: &Model, raw: Option<&Value>) -> ApiResult<Orphan> {
        as_str(raw)
            .and_then(paths::norm_or_none)
            .and_then(|p| self.orphans(model).into_iter().find(|o| paths::same(&o.path, &p)))
            .ok_or_else(|| ApiError::new(404, "orphan_not_found", "Zu diesem Pfad gibt es keine Angaben ohne Ordner."))
    }

    pub(crate) fn get_orphans(&self) -> ApiResult<Response> {
        let model = self.read_model()?;
        let list: Vec<Value> = self
            .orphans(&model)
            .iter()
            .map(|o| {
                json!({
                    "path": o.path,
                    "name": paths::leaf(&o.path),
                    "parentExists": o.parent_exists,
                    "description": o.meta.description,
                    "hasNotes": !o.meta.notes.trim().is_empty(),
                    "todos": o.meta.todos.len(),
                    "links": o.meta.links.len(),
                })
            })
            .collect();
        Ok(Response::ok(json!({ "orphans": list })))
    }

    /// Body: { from, to }: Angaben ohne Ordner einem vorhandenen Projekt geben. Hat es schon eigene, werden beide
    /// zusammengeführt; bei einfachen Feldern gewinnt der eigene Wert des Projekts.
    pub(crate) fn assign_orphan(&self, req: &Request) -> ApiResult<Response> {
        let body = req.json_object(MAX_BODY_BYTES)?;
        let mut model = self.read_model()?;
        let old = self.find_orphan(&model, field(&body, "from"))?;
        let entry = self.resolve_project(&model, field(&body, "to"))?;
        let mut merged = merge(stored_meta(&model, &entry.path), old.meta);
        if over_limits(&merged) {
            return Err(ApiError::new(
                409,
                "orphan_limits",
                "Zusammen wären die Angaben zu umfangreich (höchstens 200 To-dos, 30 Links und 20.000 Zeichen Notizen).",
            ));
        }
        merged.updated_at = Value::String(now_iso());
        merged.folder_id = platform::folder_id(&entry.path);
        forget(&mut model, &old.path);
        model.set_project(&entry.path, merged.to_stored());
        self.save_model(&model)?;
        self.log(&format!("Angaben zugeordnet: {} -> {}", old.path, entry.path));
        Ok(Response::ok(self.project_view(&model, &entry, false, false)))
    }

    /// Body: { path }: Angaben ohne Ordner endgültig entfernen.
    pub(crate) fn delete_orphan(&self, req: &Request) -> ApiResult<Response> {
        let body = req.json_object(MAX_BODY_BYTES)?;
        let mut model = self.read_model()?;
        let old = self.find_orphan(&model, field(&body, "path"))?;
        forget(&mut model, &old.path);
        self.save_model(&model)?;
        self.log(&format!("Angaben ohne Ordner entfernt: {}", old.path));
        Ok(Response::ok(json!({ "ok": true, "path": old.path })))
    }
}

fn forget(model: &mut Model, path: &str) {
    model.remove_project(path);
    if let Some(i) = find_in(&model.hidden_paths, path) {
        model.hidden_paths.remove(i);
    }
}

/// `own`: Angaben des Projekts, `old`: die ohne Ordner. Nichts geht verloren: Weicht die alte Beschreibung ab,
/// kommt sie in die Notizen.
fn merge(own: Meta, old: Meta) -> Meta {
    let mut notes = vec![own.notes];
    let description = if own.description.is_empty() {
        old.description
    } else {
        if own.description != old.description {
            notes.push(old.description);
        }
        own.description
    };
    notes.push(old.notes);
    notes.retain(|n| !n.trim().is_empty());
    let mut links = own.links;
    for l in old.links {
        if !links.iter().any(|x| x.get("url") == l.get("url")) {
            links.push(l);
        }
    }
    let mut todos = old.todos;
    todos.extend(own.todos);
    Meta {
        category: own.category.or(old.category),
        description,
        status: if own.status == VALID_STATUS[0] { old.status } else { own.status },
        priority: if own.priority == VALID_PRIORITY[1] { old.priority } else { own.priority },
        deadline: own.deadline.or(old.deadline),
        notes: notes.join("\n\n"),
        links,
        todos,
        pinned: own.pinned || old.pinned,
        start: own.start.or(old.start),
        updated_at: own.updated_at,
        folder_id: own.folder_id,
    }
}
