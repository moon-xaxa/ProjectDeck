//! Projektliste bilden (Scan-Ordner + einzeln hinzugefügte), „Zuletzt geändert“ ermitteln,
//! Projekt-Ansicht für das Fenster zusammenstellen.

use crate::meta::{self, resolve_start_file, start_target_exists};
use crate::model::Model;
use crate::paths;
use crate::Api;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant, SystemTime};

/// „Zuletzt geändert“: höchstens so viele Einträge pro Projekt …
pub const SCAN_MAX_ENTRIES: usize = 20_000;
/// … oder so viele Millisekunden
pub const SCAN_MAX_MS: u128 = 1500;
/// So viele Projekte gleichzeitig durchsuchen
const SCAN_THREADS: usize = 4;
/// Ergebnisse so lange merken
pub const CACHE_TTL: Duration = Duration::from_secs(60);

/// Ordner, die beim Ermitteln von „Zuletzt geändert“ nicht betreten werden
const EXCLUDED_DIR_NAMES: [&str; 16] = [
    ".git", "node_modules", ".venv", "venv", "__pycache__", "dist", "build", ".next", ".cache", "target",
    ".pytest_cache", ".mypy_cache", ".turbo", ".vercel", "coverage", ".playwright-mcp",
];

#[derive(Clone, Debug)]
pub struct Entry {
    pub path: String,
    pub name: String,
    pub source: &'static str, // "scan" oder "manual"
    pub missing: bool,
    pub hidden: bool,
}

pub struct Entries {
    pub entries: Vec<Entry>,
    pub warnings: Vec<String>,
    pub warning_items: Vec<Value>,
}

#[derive(Clone, Debug)]
pub struct LastModified {
    pub time: Option<String>,
    pub file: Option<String>,
    pub partial: bool,
}

/// Versteckter Ordner (Windows: Attribut „versteckt“; überall: Name beginnt mit Punkt)
fn is_hidden_dir(entry: &fs::DirEntry, name: &str) -> bool {
    if name.starts_with('.') {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if let Ok(m) = entry.metadata() {
            return m.file_attributes() & 0x2 != 0;
        }
    }
    let _ = entry;
    false
}

/// Ordner (auch Verknüpfungen/Junctions auf Ordner, wie DirectoryInfo.EnumerateDirectories)
fn is_dir_entry(entry: &fs::DirEntry) -> bool {
    match entry.file_type() {
        Ok(t) if t.is_dir() => true,
        Ok(t) if t.is_symlink() => fs::metadata(entry.path()).map(|m| m.is_dir()).unwrap_or(false),
        _ => false,
    }
}

/// Get-ProjectEntries
pub fn entries(model: &Model, include_hidden: bool) -> Entries {
    let mut out = Entries { entries: Vec::new(), warnings: Vec::new(), warning_items: Vec::new() };
    let mut seen: HashSet<String> = HashSet::new();
    let hidden: HashSet<String> = model.hidden_paths.iter().map(|h| paths::key(h)).collect();

    for root in &model.scan_roots {
        if !paths::dir_exists(root) {
            out.warnings.push(format!("Scan-Ordner nicht erreichbar: {root}"));
            out.warning_items.push(json!({ "code": "scan_root_unreachable", "path": root }));
            continue;
        }
        let mut dirs: Vec<(String, String)> = Vec::new();
        let mut failed = false;
        match fs::read_dir(root) {
            Ok(rd) => {
                for e in rd {
                    let Ok(e) = e else {
                        failed = true;
                        break;
                    };
                    if !is_dir_entry(&e) {
                        continue;
                    }
                    let name = e.file_name().to_string_lossy().into_owned();
                    if is_hidden_dir(&e, &name) {
                        continue;
                    }
                    dirs.push((name.clone(), paths::join(root, &name)));
                }
            }
            Err(_) => failed = true,
        }
        // Windows liefert die Ordner schon sortiert; anderswo ist die Reihenfolge zufällig
        if !cfg!(windows) {
            dirs.sort_by(|a, b| a.0.to_lowercase().cmp(&b.0.to_lowercase()).then_with(|| a.0.cmp(&b.0)));
        }
        for (name, path) in dirs {
            if !seen.insert(paths::key(&path)) {
                continue;
            }
            let is_hidden = hidden.contains(&paths::key(&path));
            if is_hidden && !include_hidden {
                continue;
            }
            out.entries.push(Entry { path, name, source: "scan", missing: false, hidden: is_hidden });
        }
        if failed {
            out.warnings.push(format!("Scan-Ordner konnte nicht gelesen werden: {root}"));
            out.warning_items.push(json!({ "code": "scan_root_unreadable", "path": root }));
        }
    }
    for path in &model.manual_paths {
        if !seen.insert(paths::key(path)) {
            continue;
        }
        let is_hidden = hidden.contains(&paths::key(path));
        if is_hidden && !include_hidden {
            continue;
        }
        out.entries.push(Entry {
            path: path.clone(),
            name: paths::leaf(path),
            source: "manual",
            missing: !paths::dir_exists(path),
            hidden: is_hidden,
        });
    }
    out
}

struct Item {
    path: PathBuf,
    name: String,
    is_dir: bool,
    is_link: bool,
    modified: Option<SystemTime>,
}

fn list_dir(dir: &Path) -> Vec<Item> {
    let Ok(rd) = fs::read_dir(dir) else { return Vec::new() };
    let mut items = Vec::new();
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        let Ok(meta) = e.metadata() else { continue }; // folgt Verknüpfungen nicht
        #[cfg(windows)]
        let (is_dir, is_link) = {
            use std::os::windows::fs::MetadataExt;
            let a = meta.file_attributes();
            (a & 0x10 != 0, a & 0x400 != 0)
        };
        #[cfg(not(windows))]
        let (is_dir, is_link) = {
            let t = meta.file_type();
            if t.is_symlink() {
                (fs::metadata(e.path()).map(|m| m.is_dir()).unwrap_or(false), true)
            } else {
                (t.is_dir(), false)
            }
        };
        items.push(Item { path: e.path(), name, is_dir, is_link, modified: meta.modified().ok() });
    }
    items
}

/// Get-LastModified: jüngste Datei im Projekt (mit Grenzen für Anzahl und Zeit).
pub fn last_modified(project_dir: &str, excluded_full: &[String]) -> LastModified {
    let root = PathBuf::from(project_dir);
    let mut best: Option<(SystemTime, PathBuf)> = None;
    let mut count = 0usize;
    let mut stop = false;
    let started = Instant::now();
    let mut stack = vec![root.clone()];
    while let Some(dir) = stack.pop() {
        if stop {
            break;
        }
        let items = list_dir(&dir);
        for f in items.iter().filter(|i| !i.is_dir) {
            if let Some(t) = f.modified {
                if best.as_ref().map(|(b, _)| t > *b).unwrap_or(true) {
                    best = Some((t, f.path.clone()));
                }
            }
            count += 1;
            if count >= SCAN_MAX_ENTRIES || (count.is_multiple_of(256) && started.elapsed().as_millis() >= SCAN_MAX_MS) {
                stop = true;
                break;
            }
        }
        if stop {
            break;
        }
        for d in items.iter().filter(|i| i.is_dir) {
            count += 1;
            if EXCLUDED_DIR_NAMES.iter().any(|n| crate::util::eq_ic(n, &d.name)) {
                continue;
            }
            let full = d.path.to_string_lossy();
            if excluded_full.iter().any(|x| paths::same(x, &full)) {
                continue;
            }
            // Verknüpfungen/Junctions nicht verfolgen (Schleifengefahr)
            if d.is_link {
                continue;
            }
            stack.push(d.path.clone());
        }
        if !stack.is_empty() && started.elapsed().as_millis() >= SCAN_MAX_MS {
            stop = true;
        }
    }
    match best {
        None => LastModified {
            time: fs::metadata(&root).and_then(|m| m.modified()).ok().map(crate::util::iso_utc),
            file: None,
            partial: stop,
        },
        Some((t, file)) => {
            let rel = file
                .strip_prefix(&root)
                .map(|r| r.to_string_lossy().into_owned())
                .unwrap_or_else(|_| file.to_string_lossy().into_owned());
            LastModified { time: Some(crate::util::iso_utc(t)), file: Some(rel), partial: stop }
        }
    }
}

impl Api {
    fn last_modified_cached(&self, project_dir: &str, force: bool) -> LastModified {
        let k = paths::key(project_dir);
        if !force {
            let cache = self.lm_cache.lock().unwrap_or_else(|p| p.into_inner());
            if let Some((lm, at)) = cache.get(&k) {
                if at.elapsed() < CACHE_TTL {
                    return lm.clone();
                }
            }
        }
        let lm = last_modified(project_dir, &self.excluded_full);
        self.lm_cache.lock().unwrap_or_else(|p| p.into_inner()).insert(k, (lm.clone(), Instant::now()));
        lm
    }

    pub(crate) fn forget_last_modified(&self, project_dir: Option<&str>) {
        let mut cache = self.lm_cache.lock().unwrap_or_else(|p| p.into_inner());
        match project_dir {
            Some(p) => {
                cache.remove(&paths::key(p));
            }
            None => cache.clear(),
        }
    }

    /// Ansichten aller Projekte. „Zuletzt geändert“ dauert je Projekt bis zu SCAN_MAX_MS, daher mehrere gleichzeitig.
    pub(crate) fn project_views(&self, model: &Model, list: &[Entry], force: bool, cached_only: bool) -> Vec<Value> {
        let cpus = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1);
        let workers = if cached_only { 1 } else { cpus.min(SCAN_THREADS).min(list.len()) };
        if workers <= 1 {
            return list.iter().map(|e| self.project_view(model, e, force, cached_only)).collect();
        }
        let next = AtomicUsize::new(0);
        let work = || {
            let mut done = Vec::new();
            loop {
                let i = next.fetch_add(1, Ordering::Relaxed);
                let Some(e) = list.get(i) else { return done };
                done.push((i, self.project_view(model, e, force, cached_only)));
            }
        };
        let mut all: Vec<(usize, Value)> = std::thread::scope(|s| {
            let threads: Vec<_> = (0..workers).map(|_| s.spawn(work)).collect();
            threads.into_iter().flat_map(|t| t.join().expect("Projekt lesen")).collect()
        });
        all.sort_by_key(|(i, _)| *i);
        all.into_iter().map(|(_, v)| v).collect()
    }

    /// Get-ProjectView. `cached_only`: „Zuletzt geändert“ nur aus dem Zwischenspeicher
    /// (fehlt der Wert, ist lastModifiedPending gesetzt und das Fenster fragt danach erneut).
    pub(crate) fn project_view(&self, model: &Model, entry: &Entry, force: bool, cached_only: bool) -> Value {
        let m = meta::stored_meta(model, &entry.path);
        let (mut lm_time, mut lm_file, mut lm_partial, mut lm_pending) = (None, None, false, false);
        if !entry.missing {
            let lm = if cached_only {
                let cache = self.lm_cache.lock().unwrap_or_else(|p| p.into_inner());
                cache.get(&paths::key(&entry.path)).map(|(lm, _)| lm.clone())
            } else {
                Some(self.last_modified_cached(&entry.path, force))
            };
            match lm {
                Some(lm) => {
                    lm_time = lm.time;
                    lm_file = lm.file;
                    lm_partial = lm.partial;
                }
                None => lm_pending = true,
            }
        }
        let start_exists = match (&m.start, entry.missing) {
            (Some(s), false) if s.kind == "url" => true,
            (Some(s), false) => resolve_start_file(&entry.path, &s.value).is_some_and(|f| start_target_exists(Path::new(&f))),
            _ => false,
        };
        let is_dashboard = self.cfg.dash_dir.as_deref().map(|d| paths::same(&entry.path, d)).unwrap_or(false);
        json!({
            "id": entry.path,
            "name": entry.name,
            "path": entry.path,
            "source": entry.source,
            "missing": entry.missing,
            "hidden": entry.hidden,
            "isDashboard": is_dashboard,
            "category": m.category,
            "description": m.description,
            "start": meta::start_json(&m.start),
            "startExists": start_exists,
            "lastModified": lm_time,
            "lastModifiedFile": lm_file,
            "lastModifiedPartial": lm_partial,
            "lastModifiedPending": lm_pending,
            "status": m.status,
            "priority": m.priority,
            "deadline": m.deadline,
            "notes": m.notes,
            "links": m.links,
            "todos": m.todos,
            "pinned": m.pinned,
        })
    }
}
