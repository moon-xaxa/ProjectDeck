//! Prüft die Felder aus `PUT /api/project`, jedes in einer eigenen Funktion. Prüfungen und Fehlertexte entsprechen dem
//! PowerShell-Server (Referenztests in tests/api-test.mjs).

use crate::error::{bad, ApiResult};
use crate::meta::{self, has_dotdot, is_rooted, resolve_start_file, start_key, start_target_exists, Meta, Start};
use crate::model::Model;
use crate::paths::{self, SEP};
use crate::platform;
use crate::projects::Entry;
use crate::util::{as_str, field, is_deadline, is_link_url, is_web_url, now_iso, one_line, ps_str, ulen};
use serde_json::{json, Value};
use std::path::Path;

/// Neue Angaben eines Projekts: Was in der Anfrage fehlt, bleibt wie in `cur`.
pub(crate) fn merge(body: &Value, cur: Meta, model: &Model, entry: &Entry) -> ApiResult<Meta> {
    // Rust wertet die Felder in dieser Reihenfolge aus. Sie bestimmt, welcher Fehler zuerst gemeldet wird.
    Ok(Meta {
        status: changed(body, "status", cur.status, status)?,
        priority: changed(body, "priority", cur.priority, priority)?,
        deadline: changed(body, "deadline", cur.deadline, deadline)?,
        notes: changed(body, "notes", cur.notes, notes)?,
        description: changed(body, "description", cur.description, description)?,
        category: changed(body, "category", cur.category, |v| category(v, model))?,
        links: changed(body, "links", cur.links, links)?,
        todos: changed(body, "todos", cur.todos, todos)?,
        pinned: changed(body, "pinned", cur.pinned, pinned)?,
        start: match body.get("start") {
            Some(v) => start(v, cur.start, entry)?,
            None => cur.start,
        },
        updated_at: Value::String(now_iso()),
        folder_id: platform::folder_id(&entry.path).or(cur.folder_id),
    })
}

/// Steht das Feld in der Anfrage (auch als null), gilt der geprüfte neue Wert, sonst der bisherige.
fn changed<T>(body: &Value, key: &str, current: T, check: impl FnOnce(&Value) -> ApiResult<T>) -> ApiResult<T> {
    match body.get(key) {
        Some(v) => check(v),
        None => Ok(current),
    }
}

fn status(v: &Value) -> ApiResult<String> {
    let s = ps_str(Some(v));
    if !meta::VALID_STATUS.contains(&s.as_str()) {
        return Err(bad("invalid_status", "Ungültiger Status. Erlaubt: idee, aktiv, pausiert, fertig."));
    }
    Ok(s)
}

fn priority(v: &Value) -> ApiResult<String> {
    let s = ps_str(Some(v));
    if !meta::VALID_PRIORITY.contains(&s.as_str()) {
        return Err(bad("invalid_priority", "Ungültige Priorität. Erlaubt: hoch, mittel, niedrig."));
    }
    Ok(s)
}

fn deadline(v: &Value) -> ApiResult<Option<String>> {
    match v.as_str() {
        Some("") => Ok(None),
        text if is_deadline(Some(v)) => Ok(text.map(String::from)),
        _ => Err(bad("invalid_deadline", "Ungültige Deadline. Erwartet: null oder JJJJ-MM-TT.")),
    }
}

fn notes(v: &Value) -> ApiResult<String> {
    let s = match v {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        _ => return Err(bad("notes_not_text", "Notizen müssen Text sein.")),
    };
    if ulen(&s) > 20000 {
        return Err(bad("notes_too_long", "Notizen dürfen höchstens 20.000 Zeichen lang sein.").with("max", 20000));
    }
    Ok(s)
}

/// Auch für neue manuelle Projekte (`POST /api/manual`)
pub(crate) fn description(v: &Value) -> ApiResult<String> {
    let s = match v {
        Value::Null => String::new(),
        Value::String(s) => one_line(s),
        _ => return Err(bad("desc_not_text", "Die Beschreibung muss Text sein.")),
    };
    if ulen(&s) > 200 {
        return Err(bad("desc_too_long", "Die Beschreibung darf höchstens 200 Zeichen lang sein.").with("max", 200));
    }
    Ok(s)
}

fn category(v: &Value, model: &Model) -> ApiResult<Option<String>> {
    match v {
        Value::Null => Ok(None),
        Value::String(s) if s.trim().is_empty() => Ok(None),
        Value::String(s) => known_category(s, model).map(Some),
        _ => Err(bad("category_not_text", "Die Kategorie muss Text oder null sein.")),
    }
}

/// Name der Kategorie in der gespeicherten Schreibweise
pub(crate) fn known_category(name: &str, model: &Model) -> ApiResult<String> {
    match model.find_category(name) {
        Some(c) => Ok(c.name.clone()),
        None => Err(bad("category_unknown", &format!("Die Kategorie »{name}« gibt es nicht.")).with("name", name)),
    }
}

fn links(v: &Value) -> ApiResult<Vec<Value>> {
    let list = match v {
        Value::Null => return Ok(Vec::new()),
        Value::Array(a) => a.iter().map(link).collect::<ApiResult<Vec<_>>>()?,
        _ => return Err(bad("links_not_list", "Links müssen eine Liste sein.")),
    };
    if list.len() > 30 {
        return Err(bad("links_too_many", "Höchstens 30 Links pro Projekt.").with("max", 30));
    }
    Ok(list)
}

fn link(l: &Value) -> ApiResult<Value> {
    if !l.is_object() {
        return Err(bad("link_needs_fields", "Jeder Link braucht Titel und URL."));
    }
    let title = field(l, "title").map(Value::as_str).unwrap_or(Some(""));
    let (Some(url), Some(title)) = (as_str(field(l, "url")), title) else {
        return Err(bad("link_fields_not_text", "Titel und URL müssen Text sein."));
    };
    let (url, title) = (url.trim(), title.trim());
    if !is_link_url(url) {
        return Err(bad("link_invalid", &format!("Ungültige URL »{url}«. Erlaubt sind http://, https:// und file:.")).with("url", url));
    }
    if ulen(title) > 200 {
        return Err(bad("link_title_too_long", "Link-Titel dürfen höchstens 200 Zeichen lang sein.").with("max", 200));
    }
    Ok(json!({ "title": title, "url": url }))
}

fn todos(v: &Value) -> ApiResult<Vec<Value>> {
    let list = match v {
        Value::Null => return Ok(Vec::new()),
        Value::Array(a) => a.iter().map(todo).collect::<ApiResult<Vec<_>>>()?,
        _ => return Err(bad("todos_not_list", "To-dos müssen eine Liste sein.")),
    };
    if list.len() > 200 {
        return Err(bad("todos_too_many", "Höchstens 200 To-dos pro Projekt.").with("max", 200));
    }
    Ok(list)
}

fn todo(t: &Value) -> ApiResult<Value> {
    let done = field(t, "done").map(Value::as_bool).unwrap_or(Some(false));
    // Ist t kein Objekt, fehlt der Text
    let (Some(text), Some(done)) = (as_str(field(t, "text")), done) else {
        return Err(bad("todo_invalid", "Jedes To-do braucht einen Text und „done“ (true/false)."));
    };
    let text = one_line(text);
    if text.is_empty() {
        return Err(bad("todo_empty", "Ein To-do darf nicht leer sein."));
    }
    if ulen(&text) > 300 {
        return Err(bad("todo_too_long", "Ein To-do darf höchstens 300 Zeichen lang sein.").with("max", 300));
    }
    let due = match field(t, "due") {
        None => None,
        Some(Value::String(s)) if s.is_empty() => None,
        Some(d) if is_deadline(Some(d)) => d.as_str(),
        Some(_) => return Err(bad("todo_due_invalid", "Ungültiges Datum bei einem To-do. Erwartet: null oder JJJJ-MM-TT.")),
    };
    Ok(meta::todo_json(&text, done, due))
}

fn pinned(v: &Value) -> ApiResult<bool> {
    v.as_bool().ok_or_else(|| bad("pinned_not_bool", "„pinned“ muss true oder false sein."))
}

/// Startziel. Ob es die Datei gibt, zählt nur bei einem neuen Ziel: Sonst blockierte eine inzwischen gelöschte
/// Startdatei jedes Speichern.
fn start(v: &Value, current: Option<Start>, entry: &Entry) -> ApiResult<Option<Start>> {
    let new = parse_start(v, &entry.path)?;
    if start_key(&new) == start_key(&current) {
        return Ok(current);
    }
    match new {
        Some(s) if s.kind == "file" => existing_start_file(&s.value, entry).map(Some),
        other => Ok(other),
    }
}

fn start_outside() -> crate::ApiError {
    bad("start_outside_project", "Startziel: Die Datei muss innerhalb des Projektordners liegen.")
}

/// Startdatei im Projekt, gespeichert wird der Pfad relativ zum Projektordner
fn existing_start_file(rel: &str, entry: &Entry) -> ApiResult<Start> {
    if entry.missing {
        return Err(bad("start_project_missing", "Der Projektordner fehlt, eine Startdatei kann nicht geprüft werden."));
    }
    if is_rooted(rel) || rel.starts_with(SEP) || has_dotdot(rel) {
        return Err(start_outside());
    }
    let full = resolve_start_file(&entry.path, rel).ok_or_else(start_outside)?;
    if !start_target_exists(Path::new(&full)) {
        return Err(bad("start_file_missing", &format!("Startziel: Die Datei »{rel}« gibt es im Projekt nicht.")).with("file", rel));
    }
    let base = entry.path.trim_end_matches(SEP);
    Ok(Start { kind: "file".into(), value: full[base.len() + 1..].to_string() })
}

/// Startziel aus der Anfrage lesen (ohne Dateiprüfung).
fn parse_start(raw: &Value, id: &str) -> ApiResult<Option<Start>> {
    if raw.is_null() {
        return Ok(None);
    }
    if !raw.is_object() {
        return Err(bad("start_format", "Startziel: ungültiges Format."));
    }
    let kind = ps_str(field(raw, "type")).to_lowercase();
    let Some(value) = as_str(field(raw, "value")) else {
        return Err(bad("start_value_not_text", "Startziel: Wert muss Text sein."));
    };
    let value = value.trim();
    match kind.as_str() {
        "none" => Ok(None),
        "url" => {
            if !is_web_url(value) {
                return Err(bad("start_url_invalid", "Startziel: Bitte eine Webadresse mit http:// oder https:// angeben."));
            }
            Ok(Some(Start { kind, value: value.to_string() }))
        }
        "file" => Ok(Some(Start { value: relative_start_file(value, id)?, kind })),
        _ if value.is_empty() => Ok(None),
        _ => Err(bad("start_type_invalid", "Startziel: Typ muss file, url oder none sein.")),
    }
}

/// Angegebenen Pfad einer Startdatei auf den Projektordner beziehen
fn relative_start_file(value: &str, id: &str) -> ApiResult<String> {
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
            _ => return Err(start_outside()),
        }
    }
    if v.is_empty() {
        return Err(bad("start_file_required", "Startziel: Bitte eine Datei im Projekt angeben."));
    }
    Ok(v)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn code<T: std::fmt::Debug>(r: ApiResult<T>) -> &'static str {
        r.unwrap_err().code
    }

    #[test]
    fn missing_fields_keep_their_value() {
        let body = json!({ "notes": null });
        assert_eq!(changed(&body, "notes", "alt".to_string(), notes).unwrap(), "");
        assert_eq!(changed(&body, "status", "aktiv".to_string(), status).unwrap(), "aktiv");
    }

    #[test]
    fn simple_fields() {
        assert_eq!(status(&json!("fertig")).unwrap(), "fertig");
        assert_eq!(code(status(&json!("egal"))), "invalid_status");
        assert_eq!(code(priority(&Value::Null)), "invalid_priority");
        assert_eq!(deadline(&Value::Null).unwrap(), None);
        assert_eq!(deadline(&json!("")).unwrap(), None);
        assert_eq!(deadline(&json!("2026-12-31")).unwrap().as_deref(), Some("2026-12-31"));
        assert_eq!(code(deadline(&json!("2026-02-30"))), "invalid_deadline");
        assert_eq!(code(deadline(&json!(5))), "invalid_deadline");
        assert_eq!(code(notes(&json!("x".repeat(20001)))), "notes_too_long");
        assert_eq!(description(&json!(" a\nb ")).unwrap(), "a b");
        assert_eq!(code(pinned(&Value::Null)), "pinned_not_bool");
    }

    #[test]
    fn lists() {
        assert!(links(&Value::Null).unwrap().is_empty());
        assert_eq!(links(&json!([{ "url": " https://a.b " }])).unwrap(), [json!({ "title": "", "url": "https://a.b" })]);
        assert_eq!(code(links(&json!(["x"]))), "link_needs_fields");
        assert_eq!(code(links(&json!([{ "title": "ohne Adresse" }]))), "link_fields_not_text");
        assert_eq!(code(links(&json!([{ "url": "javascript:x" }]))), "link_invalid");
        assert_eq!(code(links(&json!(vec![json!({ "url": "https://a.b" }); 31]))), "links_too_many");
        assert_eq!(todos(&json!([{ "text": "a", "due": "" }])).unwrap(), [json!({ "text": "a", "done": false })]);
        assert_eq!(code(todos(&json!(["x"]))), "todo_invalid");
        assert_eq!(code(todos(&json!([{ "text": "a", "done": "ja" }]))), "todo_invalid");
        assert_eq!(code(todos(&json!([{ "text": "  " }]))), "todo_empty");
        assert_eq!(code(todos(&json!([{ "text": "a", "due": "bald" }]))), "todo_due_invalid");
    }

    #[test]
    fn start_types() {
        assert_eq!(parse_start(&json!({ "type": "none", "value": "x" }), "/p").unwrap(), None);
        assert_eq!(parse_start(&json!({ "type": "", "value": "" }), "/p").unwrap(), None);
        assert_eq!(code(parse_start(&json!({ "type": "file", "value": "" }), "/p")), "start_file_required");
        assert_eq!(code(parse_start(&json!({ "type": "url", "value": "" }), "/p")), "start_url_invalid");
        assert_eq!(code(parse_start(&json!({ "type": "egal", "value": "x" }), "/p")), "start_type_invalid");
        assert_eq!(code(parse_start(&json!({ "type": "file" }), "/p")), "start_value_not_text");
    }
}
