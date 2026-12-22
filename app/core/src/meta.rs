//! Metadaten eines Projekts (Status, Priorität, Notizen, Links, To-dos, Startziel …):
//! gespeicherte Werte lesen und ungültige durch Standardwerte ersetzen.

use crate::model::Model;
use crate::paths::{self, SEP};
use crate::util::{as_str, field, field_of, is_deadline, is_link_url, ps_str};
use serde_json::{json, Map, Value};
use std::path::Path;

pub const VALID_STATUS: [&str; 4] = ["idee", "aktiv", "pausiert", "fertig"];
pub const VALID_PRIORITY: [&str; 3] = ["hoch", "mittel", "niedrig"];

#[derive(Clone, Debug, PartialEq)]
pub struct Start {
    pub kind: String, // "file" oder "url"
    pub value: String,
}

impl Start {
    pub fn to_json(&self) -> Value {
        json!({ "type": self.kind, "value": self.value })
    }
}

pub fn start_json(s: &Option<Start>) -> Value {
    s.as_ref().map(Start::to_json).unwrap_or(Value::Null)
}

/// Schlüssel zum Vergleich zweier Startziele
pub fn start_key(s: &Option<Start>) -> String {
    s.as_ref().map(|s| format!("{}|{}", s.kind, s.value)).unwrap_or_default()
}

#[derive(Clone, Debug)]
pub struct Meta {
    pub category: Option<String>,
    pub description: String,
    pub status: String,
    pub priority: String,
    pub deadline: Option<String>,
    pub notes: String,
    pub links: Vec<Value>,
    pub todos: Vec<Value>,
    /// Steht in der Übersicht immer vorne
    pub pinned: bool,
    pub start: Option<Start>,
    pub updated_at: Value,
    /// Kennung des Ordners (platform::folder_id), damit ein umbenannter Ordner wiedererkannt wird
    pub folder_id: Option<String>,
}

impl Meta {
    /// So wird es in dashboard.json gespeichert (feste Reihenfolge der Felder).
    pub fn to_stored(&self) -> Value {
        let mut m = Map::new();
        m.insert("category".into(), self.category.clone().map(Value::String).unwrap_or(Value::Null));
        m.insert("description".into(), Value::String(self.description.clone()));
        m.insert("status".into(), Value::String(self.status.clone()));
        m.insert("priority".into(), Value::String(self.priority.clone()));
        m.insert("deadline".into(), self.deadline.clone().map(Value::String).unwrap_or(Value::Null));
        m.insert("notes".into(), Value::String(self.notes.clone()));
        m.insert("links".into(), Value::Array(self.links.clone()));
        m.insert("todos".into(), Value::Array(self.todos.clone()));
        if self.pinned {
            m.insert("pinned".into(), Value::Bool(true));
        }
        m.insert("start".into(), start_json(&self.start));
        m.insert("updatedAt".into(), self.updated_at.clone());
        if let Some(id) = &self.folder_id {
            m.insert("folderId".into(), Value::String(id.clone()));
        }
        Value::Object(m)
    }

    /// Nur Standardwerte: Hier ginge nichts verloren.
    pub fn is_blank(&self) -> bool {
        self.category.is_none()
            && self.description.is_empty()
            && self.status == VALID_STATUS[0]
            && self.priority == VALID_PRIORITY[1]
            && self.deadline.is_none()
            && self.notes.trim().is_empty()
            && self.links.is_empty()
            && self.todos.is_empty()
            && !self.pinned
            && self.start.is_none()
    }
}

/// Gespeicherte Links in Form bringen: nur gültige Adressen.
pub fn clean_links(raw: Option<&Value>) -> Vec<Value> {
    let Some(Value::Array(items)) = raw else { return Vec::new() };
    items
        .iter()
        .filter_map(|l| {
            let url = ps_str(field(l, "url"));
            if !is_link_url(&url) {
                return None;
            }
            Some(json!({ "title": ps_str(field(l, "title")), "url": url }))
        })
        .collect()
}

/// Ein To-do, wie es gespeichert und ausgeliefert wird; `due` (JJJJ-MM-TT) steht nur da, wenn es eins gibt.
pub fn todo_json(text: &str, done: bool, due: Option<&str>) -> Value {
    let mut t = json!({ "text": text, "done": done });
    if let Some(due) = due {
        t["due"] = Value::String(due.to_string());
    }
    t
}

/// Gespeicherte To-dos in Form bringen: nur Einträge mit Text, done nur bei echtem true, due nur bei gültigem Datum.
pub fn clean_todos(raw: Option<&Value>) -> Vec<Value> {
    let Some(Value::Array(items)) = raw else { return Vec::new() };
    items
        .iter()
        .filter_map(|t| {
            if !t.is_object() {
                return None;
            }
            let text = as_str(field(t, "text"))?;
            if text.trim().is_empty() {
                return None;
            }
            let done = field(t, "done").and_then(Value::as_bool).unwrap_or(false);
            let due = field(t, "due").filter(|d| is_deadline(Some(d))).and_then(Value::as_str);
            Some(todo_json(text, done, due))
        })
        .collect()
}

/// Gespeichertes Startziel in Form bringen (ohne Dateiprüfung).
pub fn clean_start(raw: Option<&Value>) -> Option<Start> {
    let raw = raw.filter(|v| v.is_object())?;
    let kind = ps_str(field(raw, "type")).to_lowercase();
    let value = as_str(field(raw, "value")).filter(|v| !v.is_empty())?;
    if kind == "file" || kind == "url" {
        Some(Start { kind, value: value.to_string() })
    } else {
        None
    }
}

/// Get-StoredMeta
pub fn stored_meta(model: &Model, id: &str) -> Meta {
    let e = model.project(id);
    let status = ps_str(field_of(e, "status"));
    let priority = ps_str(field_of(e, "priority"));
    let deadline = field_of(e, "deadline");
    let cat = model.find_category(&ps_str(field_of(e, "category")));
    Meta {
        category: cat.map(|c| c.name.clone()),
        description: as_str(field_of(e, "description")).unwrap_or("").to_string(),
        status: if VALID_STATUS.contains(&status.as_str()) { status } else { "idee".into() },
        priority: if VALID_PRIORITY.contains(&priority.as_str()) { priority } else { "mittel".into() },
        deadline: if is_deadline(deadline) { deadline.and_then(Value::as_str).map(String::from) } else { None },
        notes: as_str(field_of(e, "notes")).unwrap_or("").to_string(),
        links: clean_links(field_of(e, "links")),
        todos: clean_todos(field_of(e, "todos")),
        pinned: field_of(e, "pinned").and_then(Value::as_bool).unwrap_or(false),
        start: clean_start(field_of(e, "start")),
        updated_at: field_of(e, "updatedAt").cloned().unwrap_or(Value::Null),
        folder_id: as_str(field_of(e, "folderId")).map(String::from),
    }
}

/// Relativen Pfad einer Startdatei auf den Projektordner beziehen. None, wenn er hinausführt.
pub fn resolve_start_file(project: &str, rel: &str) -> Option<String> {
    if rel.trim().is_empty() {
        return None;
    }
    let r = to_native_seps(rel.trim().trim_matches('"'));
    if is_rooted(&r) || r.starts_with(SEP) || has_dotdot(&r) {
        return None;
    }
    let full = paths::normalize(&paths::join(project, &r))?;
    if !paths::strictly_inside(&full, project) {
        return None;
    }
    Some(full)
}

pub fn to_native_seps(s: &str) -> String {
    if cfg!(windows) { s.replace('/', "\\") } else { s.replace('\\', "/") }
}

/// IsPathRooted
pub fn is_rooted(s: &str) -> bool {
    if cfg!(windows) {
        let b = s.as_bytes();
        s.starts_with('\\') || s.starts_with('/') || (b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':')
    } else {
        s.starts_with('/')
    }
}

/// Gibt es das Startziel? Eine Datei, unter macOS auch ein App-Paket (`.app` ist ein Ordner).
pub fn start_target_exists(p: &Path) -> bool {
    p.is_file() || (cfg!(target_os = "macos") && p.is_dir() && p.extension().is_some_and(|e| e.eq_ignore_ascii_case("app")))
}

/// Enthält einen Teil `..`
pub fn has_dotdot(s: &str) -> bool {
    s.split(['\\', '/']).any(|c| c == "..")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn todos_cleaned() {
        let raw = json!([{ "text": "Import-Aufgabe", "done": true }, { "text": "" }, "kaputt", { "text": "done kaputt", "done": "ja" }]);
        assert_eq!(
            clean_todos(Some(&raw)),
            vec![json!({ "text": "Import-Aufgabe", "done": true }), json!({ "text": "done kaputt", "done": false })]
        );
    }

    #[test]
    fn todo_due_only_when_valid() {
        let raw = json!([
            { "text": "a", "due": "2026-12-31" },
            { "text": "b", "due": "2026-02-30" },
            { "text": "c", "due": null },
            { "text": "d", "due": 5 },
        ]);
        assert_eq!(
            clean_todos(Some(&raw)),
            vec![
                json!({ "text": "a", "done": false, "due": "2026-12-31" }),
                json!({ "text": "b", "done": false }),
                json!({ "text": "c", "done": false }),
                json!({ "text": "d", "done": false }),
            ]
        );
    }

    #[cfg(windows)]
    #[test]
    fn start_files() {
        assert_eq!(resolve_start_file("C:\\p\\A", "scripts/run.ps1").as_deref(), Some("C:\\p\\A\\scripts\\run.ps1"));
        assert_eq!(resolve_start_file("C:\\p\\A", "..\\B\\x"), None);
        assert_eq!(resolve_start_file("C:\\p\\A", "C:\\p\\A\\x"), None);
    }

    #[cfg(not(windows))]
    #[test]
    fn start_files_unix() {
        assert_eq!(resolve_start_file("/p/A", "scripts\\run.sh").as_deref(), Some("/p/A/scripts/run.sh"));
        assert_eq!(resolve_start_file("/p/A", "start.command").as_deref(), Some("/p/A/start.command"));
        assert_eq!(resolve_start_file("/p/A", "../B/x"), None);
        assert_eq!(resolve_start_file("/p/A", "/p/A/x"), None);
        assert_eq!(resolve_start_file("/p/A", ""), None);
    }
}
