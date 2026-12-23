//! Abläufe der Schnittstelle auf allen Systemen (die Referenztests in tests/api-test.mjs laufen nur unter Windows).

use projectdeck_core::{paths, platform, Api, Body, Config, NoDialogs, Request};
use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};

struct Setup {
    dir: PathBuf,
    api: Api,
}

static COUNTER: AtomicU32 = AtomicU32::new(0);

impl Setup {
    /// Scan-Ordner `scan` mit den Projekten Alpha, Beta und Gamma; eigener Datenordner `data`.
    fn new() -> Setup {
        let n = COUNTER.fetch_add(1, Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!("projectdeck-api-{}-{n}", std::process::id()));
        for p in ["scan/Alpha", "scan/Beta", "scan/Gamma", "data"] {
            fs::create_dir_all(dir.join(p)).unwrap();
        }
        let api = Self::api(&dir);
        let s = Setup { dir, api };
        s.ok("PUT", "/api/settings/scanroots", json!({ "scanRoots": [s.path("scan")] }));
        s
    }

    fn api(dir: &std::path::Path) -> Api {
        Api::new(Config { data_dir: dir.join("data"), default_scan_root: None, dash_dir: None }, Box::new(NoDialogs))
    }

    /// Pfad im Testordner, so wie ihn die Schnittstelle liefert
    fn path(&self, rel: &str) -> String {
        let p = paths::norm_or_none(&self.dir.join(rel).to_string_lossy()).unwrap();
        if self.dir.join(rel).exists() { paths::real_case(&p) } else { p }
    }

    fn call(&self, method: &str, url: &str, body: Value) -> (u16, Value) {
        let body = if body.is_null() { Body::None } else { Body::Json(body) };
        let r = self.api.handle(&Request::new(method, url, body));
        (r.status, r.body)
    }

    fn ok(&self, method: &str, url: &str, body: Value) -> Value {
        let (status, body) = self.call(method, url, body);
        assert!(status < 300, "{method} {url}: {status} {body}");
        body
    }

    fn err(&self, method: &str, url: &str, body: Value) -> String {
        let (status, body) = self.call(method, url, body);
        assert!(status >= 400, "{method} {url} sollte scheitern: {body}");
        body["code"].as_str().unwrap().to_string()
    }

    fn list(&self) -> Value {
        self.ok("GET", "/api/projects?hidden=1", Value::Null)
    }

    fn project(&self, name: &str) -> Value {
        let list = self.list();
        let found = list["projects"].as_array().unwrap().iter().find(|p| p["name"] == name);
        found.unwrap_or_else(|| panic!("Projekt {name} fehlt")).clone()
    }

    fn data_file(&self) -> PathBuf {
        self.dir.join("data").join("dashboard.json")
    }

    fn files(&self, prefix: &str) -> Vec<String> {
        let names = fs::read_dir(self.dir.join("data")).unwrap().flatten();
        names.map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| n.starts_with(prefix)).collect()
    }
}

impl Drop for Setup {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}

#[test]
fn projects_in_order_with_saved_fields() {
    let s = Setup::new();
    s.ok("PUT", "/api/project", json!({ "id": s.path("scan/Beta"), "status": "aktiv", "todos": [{ "text": "Eins", "done": false }] }));
    s.ok("POST", "/api/project/hide", json!({ "id": s.path("scan/Gamma"), "hidden": true }));
    s.ok("POST", "/api/projects", json!({ "name": "Delta" }));
    let list = s.list();
    let names: Vec<&str> = list["projects"].as_array().unwrap().iter().map(|p| p["name"].as_str().unwrap()).collect();
    assert_eq!(names, ["Alpha", "Beta", "Delta", "Gamma"], "Reihenfolge trotz gleichzeitigem Durchsuchen");
    assert_eq!(list["projects"][1]["status"], "aktiv");
    assert_eq!(list["projects"][1]["todos"][0]["text"], "Eins");
    assert_eq!(list["projects"][3]["hidden"], true);
    assert_eq!(list["hiddenCount"], 1);
    assert!(list.get("moved").is_none() && list.get("brokenFile").is_none());
}

#[test]
fn unreadable_file_is_never_overwritten() {
    let s = Setup::new();
    let id = s.path("scan/Alpha");
    s.ok("PUT", "/api/project", json!({ "id": id, "notes": "wichtig" }));
    let file = s.data_file();
    let kept = s.dir.join("beiseite.json");
    // Ein Ordner an dieser Stelle lässt sich auf keinem System als Datei lesen
    fs::rename(&file, &kept).unwrap();
    fs::create_dir(&file).unwrap();
    assert_eq!(s.err("PUT", "/api/project", json!({ "id": id, "notes": "neu" })), "data_unreadable");
    assert_eq!(s.err("PUT", "/api/settings/categories", json!({ "categories": [] })), "data_unreadable");
    assert_eq!(s.err("GET", "/api/projects", Value::Null), "data_unreadable");
    assert!(file.is_dir() && s.files("dashboard.json.bak-").is_empty(), "nicht angefasst");
    fs::remove_dir(&file).unwrap();
    fs::rename(&kept, &file).unwrap();
    assert_eq!(s.project("Alpha")["notes"], "wichtig");
}

/// Wie ein Virenscanner, der die Datei allein für sich öffnet
#[cfg(windows)]
#[test]
fn locked_file_waits_or_fails() {
    use std::os::windows::fs::OpenOptionsExt;
    let s = Setup::new();
    let id = s.path("scan/Alpha");
    s.ok("PUT", "/api/project", json!({ "id": id, "notes": "wichtig" }));
    let lock = || fs::OpenOptions::new().read(true).share_mode(0).open(s.data_file()).unwrap();
    let held = lock();
    assert_eq!(s.err("PUT", "/api/project", json!({ "id": id, "status": "aktiv" })), "data_unreadable");
    drop(held);
    assert_eq!(s.project("Alpha")["notes"], "wichtig");
    // Kurze Sperre: Das Lesen wartet sie ab
    let held = lock();
    std::thread::scope(|t| {
        t.spawn(|| {
            std::thread::sleep(std::time::Duration::from_millis(150));
            drop(held);
        });
        s.ok("PUT", "/api/project", json!({ "id": id, "status": "aktiv" }));
    });
    let p = s.project("Alpha");
    assert_eq!((p["notes"].as_str(), p["status"].as_str()), (Some("wichtig"), Some("aktiv")));
}

#[test]
fn broken_file_is_reported() {
    let s = Setup::new();
    fs::write(s.data_file(), "{ kaputt").unwrap();
    let list = s.list();
    assert_eq!(list["firstRun"], true);
    let name = list["brokenFile"].as_str().unwrap().to_string();
    assert_eq!(fs::read_to_string(s.dir.join("data").join(&name)).unwrap(), "{ kaputt");
    // Bleibt gemeldet, bis wieder etwas gespeichert ist
    assert_eq!(s.list()["brokenFile"], name.as_str());
    s.ok("PUT", "/api/settings/scanroots", json!({ "scanRoots": [] }));
    assert!(s.list().get("brokenFile").is_none());
}

#[test]
fn daily_backup_keeps_the_first_state_of_the_day() {
    let s = Setup::new();
    let before = fs::read_to_string(s.data_file()).unwrap();
    for i in 1..=9 {
        fs::write(s.dir.join("data").join(format!("dashboard.auto-2020010{i}.json")), "alt").unwrap();
    }
    for notes in ["eins", "zwei"] {
        s.ok("PUT", "/api/project", json!({ "id": s.path("scan/Alpha"), "notes": notes }));
    }
    let mut files = s.files("dashboard.auto-");
    files.sort();
    assert_eq!(files.len(), 7, "nur die neuesten sieben: {files:?}");
    let today = fs::read_to_string(s.dir.join("data").join(files.last().unwrap())).unwrap();
    assert_eq!(today, before);
}

#[test]
fn renamed_folder_keeps_its_data() {
    let s = Setup::new();
    let old = s.path("scan/Alpha");
    assert!(platform::folder_id(&old).is_some(), "Testordner braucht ein Dateisystem mit Ordner-Kennung");
    s.ok("PUT", "/api/project", json!({ "id": old, "notes": "wichtig" }));
    s.ok("POST", "/api/project/hide", json!({ "id": old, "hidden": true }));
    fs::rename(s.dir.join("scan/Alpha"), s.dir.join("scan/Umbenannt")).unwrap();
    let new = s.path("scan/Umbenannt");
    let list = s.list();
    assert_eq!(list["moved"], json!([{ "from": old, "to": new }]));
    let p = s.project("Umbenannt");
    assert_eq!((p["notes"].as_str(), p["hidden"].as_bool()), (Some("wichtig"), Some(true)));
    // Die Oberfläche kennt vielleicht noch den alten Pfad
    let p = s.ok("PUT", "/api/project", json!({ "id": old, "status": "aktiv" }));
    assert_eq!(p["id"], new.as_str());
    // Zweites Umbenennen, dazu ein neuer Ordner mit dem alten Namen: der bekommt nichts
    fs::rename(s.dir.join("scan/Umbenannt"), s.dir.join("scan/Zuletzt")).unwrap();
    fs::create_dir(s.dir.join("scan/Umbenannt")).unwrap();
    s.list();
    assert_eq!(s.project("Umbenannt")["notes"], "wichtig", "Ein vorhandener Ordner behält die Angaben seines Pfads");
}

#[test]
fn old_files_get_folder_ids_on_load() {
    let s = Setup::new();
    let id = s.path("scan/Alpha");
    // Stand einer älteren Version: ohne Kennung
    let doc = json!({ "version": 2, "settings": { "scanRoots": [s.path("scan")] }, "projects": { id: { "notes": "alt" } } });
    fs::write(s.data_file(), doc.to_string()).unwrap();
    s.list();
    fs::rename(s.dir.join("scan/Alpha"), s.dir.join("scan/Neu")).unwrap();
    assert_eq!(s.project("Neu")["notes"], "alt");
}

#[test]
fn orphans_can_be_assigned_and_deleted() {
    let s = Setup::new();
    let (alpha, beta, gamma) = (s.path("scan/Alpha"), s.path("scan/Beta"), s.path("scan/Gamma"));
    s.ok("PUT", "/api/project", json!({ "id": alpha, "description": "Alt", "notes": "alte Notiz", "status": "aktiv",
        "links": [{ "title": "a", "url": "https://a.b" }], "todos": [{ "text": "alt", "done": false, "due": "2026-12-31" }],
        "pinned": true }));
    s.ok("PUT", "/api/project", json!({ "id": beta, "notes": "weg damit" }));
    s.ok("PUT", "/api/project", json!({ "id": gamma, "description": "Neu", "notes": "neue Notiz", "priority": "hoch",
        "links": [{ "title": "b", "url": "https://a.b" }], "todos": [{ "text": "neu", "done": true }] }));
    assert_eq!(s.ok("GET", "/api/orphans", Value::Null)["orphans"], json!([]));
    fs::remove_dir(&alpha).unwrap();
    fs::remove_dir(&beta).unwrap();
    let list = s.ok("GET", "/api/orphans", Value::Null);
    assert_eq!(list["orphans"].as_array().unwrap().len(), 2);
    assert_eq!(list["orphans"][0], json!({ "path": alpha, "name": "Alpha", "parentExists": true, "description": "Alt",
        "hasNotes": true, "todos": 1, "links": 1 }));

    // Ein vorhandenes Projekt ist nie „ohne Ordner“
    assert_eq!(s.err("POST", "/api/orphans/delete", json!({ "path": gamma })), "orphan_not_found");
    assert_eq!(s.err("POST", "/api/orphans/assign", json!({ "from": alpha, "to": beta })), "project_not_found");

    let p = s.ok("POST", "/api/orphans/assign", json!({ "from": alpha, "to": gamma }));
    assert_eq!(p["description"], "Neu");
    assert_eq!(p["notes"], "neue Notiz\n\nAlt\n\nalte Notiz");
    assert_eq!((p["status"].as_str(), p["priority"].as_str()), (Some("aktiv"), Some("hoch")));
    assert_eq!(p["links"], json!([{ "title": "b", "url": "https://a.b" }]));
    assert_eq!(p["todos"], json!([{ "text": "alt", "done": false, "due": "2026-12-31" }, { "text": "neu", "done": true }]));
    assert_eq!(p["pinned"], true);
    s.ok("POST", "/api/orphans/delete", json!({ "path": beta }));
    assert_eq!(s.ok("GET", "/api/orphans", Value::Null)["orphans"], json!([]));
}

#[test]
fn orphans_exceeding_the_limits_stay() {
    let s = Setup::new();
    let (alpha, beta) = (s.path("scan/Alpha"), s.path("scan/Beta"));
    s.ok("PUT", "/api/project", json!({ "id": alpha, "notes": "x".repeat(15000) }));
    s.ok("PUT", "/api/project", json!({ "id": beta, "notes": "y".repeat(15000) }));
    fs::remove_dir(&alpha).unwrap();
    assert_eq!(s.err("POST", "/api/orphans/assign", json!({ "from": alpha, "to": beta })), "orphan_limits");
    assert_eq!(s.ok("GET", "/api/orphans", Value::Null)["orphans"].as_array().unwrap().len(), 1);
}

#[test]
fn new_project_asks_about_old_data() {
    let s = Setup::new();
    let alpha = s.path("scan/Alpha");
    s.ok("PUT", "/api/project", json!({ "id": alpha, "notes": "alt" }));
    fs::remove_dir(&alpha).unwrap();
    assert_eq!(s.err("POST", "/api/projects", json!({ "name": "Alpha" })), "old_data");
    assert!(!s.dir.join("scan/Alpha").exists(), "noch nichts angelegt");
    let p = s.ok("POST", "/api/projects", json!({ "name": "Alpha", "oldData": "keep" }));
    assert_eq!(p["notes"], "alt");
    fs::remove_dir(&alpha).unwrap();
    let p = s.ok("POST", "/api/projects", json!({ "name": "Alpha", "oldData": "discard" }));
    assert_eq!(p["notes"], "");
    assert_eq!(s.project("Alpha")["notes"], "");
}

#[test]
fn import_from_other_system_changes_nothing() {
    let s = Setup::new();
    s.ok("PUT", "/api/project", json!({ "id": s.path("scan/Alpha"), "notes": "bleibt" }));
    let before = fs::read_to_string(s.data_file()).unwrap();
    let (root, project) = if cfg!(windows) { ("/Users/x/P", "/Users/x/P/A") } else { ("D:\\P", "D:\\P\\A") };
    let foreign = json!({ "app": "projectdeck", "data": { "version": 2, "settings": { "scanRoots": [root] }, "projects": { project: { "notes": "x" } } } });
    assert_eq!(s.err("POST", "/api/import", foreign), "import_other_system");
    let too_much = json!({ "projects": { s.path("scan/Alpha"): { "links": vec![json!({ "title": "", "url": "https://a.b" }); 31] } } });
    assert_eq!(s.err("POST", "/api/import", too_much), "import_limits");
    assert_eq!(fs::read_to_string(s.data_file()).unwrap(), before);
    assert!(s.files("dashboard.json.vor-import-").is_empty());
    // Eigene Sicherung geht weiterhin, auch eine ganz ohne Pfade
    let own = s.ok("GET", "/api/export", Value::Null);
    assert_eq!(s.ok("POST", "/api/import", own)["projects"], 1);
    assert_eq!(s.project("Alpha")["notes"], "bleibt");
    s.ok("POST", "/api/import", json!({ "settings": { "scanRoots": [] } }));
}

#[test]
fn folder_with_a_scan_root_inside_cannot_be_deleted() {
    let s = Setup::new();
    fs::create_dir(s.dir.join("scan/Alpha/innen")).unwrap();
    s.ok("PUT", "/api/settings/scanroots", json!({ "scanRoots": [s.path("scan"), s.path("scan/Alpha/innen")] }));
    assert_eq!(s.err("POST", "/api/project/delete", json!({ "id": s.path("scan/Alpha") })), "delete_protected");
    assert!(s.dir.join("scan/Alpha/innen").is_dir());
}

#[test]
fn category_names_of_both_languages_are_reserved() {
    let s = Setup::new();
    for name in ["Alle", "ohne kategorie", "ALL", "No category"] {
        let body = json!({ "categories": [{ "name": name, "color": "#e0a84f" }] });
        assert_eq!(s.err("PUT", "/api/settings/categories", body), "category_reserved", "{name}");
    }
}

// ------------------------------------------------------------ Papierkorb
// Verschiebt wirklich etwas in den Papierkorb des Systems, daher nur in der CI (`-- --include-ignored`).

/// Scan-Ordner mit einem Projekt, das es im Papierkorb kein zweites Mal gibt
fn setup_for_trash(label: &str) -> (Setup, String, PathBuf) {
    let s = Setup::new();
    let name = format!("projectdeck-{label}-{}", std::process::id());
    let dir = s.dir.join("scan").join(&name);
    fs::create_dir_all(dir.join("unterordner")).unwrap();
    fs::write(dir.join("unterordner").join("wichtig.txt"), "Inhalt").unwrap();
    (s, name, dir)
}

/// Holt den Ordner aus dem Papierkorb an seinen alten Platz zurück; false, wenn er dort nicht liegt.
#[cfg(not(target_os = "macos"))]
fn restore_from_trash(name: &str, _dir: &std::path::Path) -> bool {
    use trash::os_limited::{list, restore_all};
    let items: Vec<_> = list().unwrap().into_iter().filter(|i| i.name == name).collect();
    let found = items.len() == 1;
    restore_all(items).unwrap();
    found
}

#[cfg(target_os = "macos")]
fn restore_from_trash(name: &str, dir: &std::path::Path) -> bool {
    let item = PathBuf::from(std::env::var_os("HOME").unwrap()).join(".Trash").join(name);
    fs::rename(item, dir).is_ok()
}

#[test]
#[ignore = "legt einen Ordner in den echten Papierkorb"]
fn deleted_project_is_in_the_trash_and_can_be_restored() {
    let (s, name, dir) = setup_for_trash("papierkorb");
    let id = s.path(&format!("scan/{name}"));
    s.ok("PUT", "/api/project", json!({ "id": id, "notes": "gehört dazu" }));
    s.ok("PUT", "/api/project", json!({ "id": s.path("scan/Alpha"), "notes": "bleibt" }));
    s.ok("POST", "/api/project/hide", json!({ "id": id, "hidden": true }));

    assert_eq!(s.ok("POST", "/api/project/delete", json!({ "id": id })), json!({ "ok": true, "id": id }));

    assert!(!dir.exists(), "Ordner ist noch da");
    let doc = s.ok("GET", "/api/export", Value::Null);
    let projects = doc["data"]["projects"].as_object().unwrap();
    assert_eq!(projects.len(), 1, "nur die Angaben des gelöschten Projekts sind weg: {projects:?}");
    assert_eq!(doc["data"]["settings"]["hiddenPaths"], json!([]));
    assert_eq!(s.project("Alpha")["notes"], "bleibt");
    assert_eq!(s.err("POST", "/api/project/delete", json!({ "id": id })), "project_not_found");

    // Das Wichtigste: nicht endgültig gelöscht
    assert!(restore_from_trash(&name, &dir), "liegt nicht im Papierkorb");
    assert_eq!(fs::read_to_string(dir.join("unterordner").join("wichtig.txt")).unwrap(), "Inhalt");
}

/// Eine geöffnete Datei verhindert das Löschen; der Ordner heißt danach wieder wie vorher.
#[cfg(windows)]
#[test]
#[ignore = "legt einen Ordner in den echten Papierkorb, falls die Prüfung versagt"]
fn project_in_use_is_not_deleted() {
    use std::os::windows::fs::OpenOptionsExt;
    let (s, name, dir) = setup_for_trash("benutzt");
    let id = s.path(&format!("scan/{name}"));
    s.ok("PUT", "/api/project", json!({ "id": id, "notes": "bleibt" }));
    let held = fs::OpenOptions::new().read(true).share_mode(0).open(dir.join("unterordner").join("wichtig.txt")).unwrap();
    assert_eq!(s.err("POST", "/api/project/delete", json!({ "id": id })), "folder_in_use");
    drop(held);
    assert_eq!(fs::read_to_string(dir.join("unterordner").join("wichtig.txt")).unwrap(), "Inhalt");
    assert_eq!(s.project(&name)["notes"], "bleibt");
}
