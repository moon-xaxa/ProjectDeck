//! Pfade: prüfen, normalisieren, vergleichen. Projekte werden über ihren vollständigen Pfad angesprochen.
//!
//! Windows: `D:\Projekte\X` oder `\\Server\Freigabe\X`, Groß-/Kleinschreibung egal.
//! macOS: `/Users/...`, Groß-/Kleinschreibung egal (Standard-Dateisystem).
//! Linux: `/home/...`, Groß-/Kleinschreibung zählt.

use crate::error::{ApiError, ApiResult};
use crate::util::eq_ic;
use std::path::Path;

pub const SEP: char = if cfg!(windows) { '\\' } else { '/' };
pub const CASE_INSENSITIVE: bool = cfg!(any(windows, target_os = "macos"));

/// Gleicher Pfad (unter Windows und macOS ohne Groß-/Kleinschreibung).
pub fn same(a: &str, b: &str) -> bool {
    if CASE_INSENSITIVE { eq_ic(a, b) } else { a == b }
}

/// Schlüssel für Nachschlagetabellen (passend zu `same`).
pub fn key(p: &str) -> String {
    if CASE_INSENSITIVE { p.to_lowercase() } else { p.to_string() }
}

/// `child` ist gleich `parent` oder liegt darin.
pub fn inside(child: &str, parent: &str) -> bool {
    let p = trim_end_sep(parent);
    if same(child, p) {
        return true;
    }
    let prefix = if p.ends_with(SEP) { p.to_string() } else { format!("{p}{SEP}") };
    child.len() > prefix.len()
        && child.is_char_boundary(prefix.len())
        && same(&child[..prefix.len()], &prefix)
}

/// `child` liegt echt in `parent` (nicht gleich).
pub fn strictly_inside(child: &str, parent: &str) -> bool {
    inside(child, parent) && !same(child, trim_end_sep(parent))
}

fn trim_end_sep(p: &str) -> &str {
    let root_len = root_of(p).map(|r| r.len()).unwrap_or(0);
    let mut s = p;
    while s.len() > root_len && (s.ends_with('\\') || s.ends_with('/')) {
        s = &s[..s.len() - 1];
    }
    s
}

/// Sieht wie ein vollständiger Pfad aus (`^[A-Za-z]:[\\/]` oder `\\Server\Freigabe`; sonst `/…`).
pub fn looks_absolute(s: &str) -> bool {
    if cfg!(windows) {
        let b = s.as_bytes();
        if b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/') {
            return true;
        }
        if let Some(rest) = s.strip_prefix("\\\\") {
            let mut parts = rest.splitn(3, '\\');
            let server = parts.next().unwrap_or("");
            let share = parts.next().unwrap_or("");
            // \\?\C:\… und \\.\… sind Gerätepfade, keine Netzfreigaben: sie würden die Systemordner-Prüfung umgehen
            return !server.is_empty() && !share.is_empty() && server != "?" && server != ".";
        }
        false
    } else {
        s.starts_with('/')
    }
}

/// Für Projekt-IDs etwas strenger, wie im PowerShell-Server (`^[A-Za-z]:\\` oder `^\\\\[^\\]+\\`).
pub fn looks_like_id(s: &str) -> bool {
    if cfg!(windows) {
        let b = s.as_bytes();
        if b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && b[2] == b'\\' {
            return true;
        }
        if let Some(rest) = s.strip_prefix("\\\\") {
            return matches!(rest.find('\\'), Some(i) if i > 0);
        }
        false
    } else {
        s.starts_with('/')
    }
}

/// Wurzel eines vollständigen Pfads: `C:\`, `\\Server\Freigabe` bzw. `/`.
pub fn root_of(p: &str) -> Option<String> {
    if cfg!(windows) {
        let b = p.as_bytes();
        if b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/') {
            return Some(format!("{}\\", &p[..2]));
        }
        if let Some(rest) = p.strip_prefix("\\\\").or_else(|| p.strip_prefix("//")) {
            let mut parts = rest.split(['\\', '/']);
            let server = parts.next().unwrap_or("");
            let share = parts.next().unwrap_or("");
            if !server.is_empty() && !share.is_empty() && server != "?" && server != "." {
                return Some(format!("\\\\{server}\\{share}"));
            }
        }
        None
    } else if p.starts_with('/') {
        Some("/".into())
    } else {
        None
    }
}

fn bad_component(c: &str) -> bool {
    if cfg!(windows) {
        c.chars().any(|ch| (ch as u32) < 32 || matches!(ch, '<' | '>' | '"' | '|' | '?' | '*' | ':'))
    } else {
        c.contains('\0')
    }
}

/// Get-NormPath: vollständiger Pfad ohne abschließenden Trenner (außer bei der Wurzel),
/// `.` und `..` aufgelöst. None bei ungültigen Zeichen oder wenn der Pfad nicht vollständig ist.
pub fn normalize(s: &str) -> Option<String> {
    let root = root_of(s)?;
    let rest: &str = if cfg!(windows) {
        if s.as_bytes().get(1) == Some(&b':') {
            &s[3..]
        } else {
            // UNC: Server und Freigabe überspringen
            let body = &s[2..];
            let mut idx = 0;
            let mut seen = 0;
            for (i, ch) in body.char_indices() {
                if ch == '\\' || ch == '/' {
                    seen += 1;
                    if seen == 2 {
                        idx = i + 1;
                        break;
                    }
                }
            }
            if seen < 2 { "" } else { &body[idx..] }
        }
    } else {
        &s[1..]
    };
    let mut comps: Vec<String> = Vec::new();
    let is_sep = |ch: char| ch == '/' || (cfg!(windows) && ch == '\\');
    for c in rest.split(is_sep) {
        match c {
            "" | "." => {}
            ".." => {
                comps.pop();
            }
            _ => {
                if bad_component(c) {
                    return None;
                }
                // Windows entfernt Punkte und Leerzeichen am Ende eines Namens
                let c = if cfg!(windows) { c.trim_end_matches(['.', ' ']) } else { c };
                if !c.is_empty() {
                    comps.push(c.to_string());
                }
            }
        }
    }
    if comps.is_empty() {
        return Some(root);
    }
    let joined = comps.join(&SEP.to_string());
    if root.ends_with(SEP) {
        Some(format!("{root}{joined}"))
    } else {
        Some(format!("{root}{SEP}{joined}"))
    }
}

/// Get-NormPathOrNull: nur vollständige Pfade, sonst None.
pub fn norm_or_none(s: &str) -> Option<String> {
    if s.trim().is_empty() || !looks_absolute(s) {
        return None;
    }
    normalize(s)
}

/// Übergeordneter Ordner (GetDirectoryName); None bei der Wurzel.
pub fn parent(p: &str) -> Option<String> {
    let root = root_of(p)?;
    if p.len() <= root.len() {
        return None;
    }
    let i = p.rfind(SEP)?;
    if i < root.len() {
        Some(root)
    } else {
        Some(p[..i].to_string())
    }
}

/// Letzter Teil des Pfads (Ordnername).
pub fn leaf(p: &str) -> String {
    let t = trim_end_sep(p);
    match t.rfind(['\\', '/']) {
        Some(i) => t[i + 1..].to_string(),
        None => t.to_string(),
    }
}

/// Join-Path
pub fn join(base: &str, name: &str) -> String {
    if base.ends_with(SEP) { format!("{base}{name}") } else { format!("{base}{SEP}{name}") }
}

pub fn dir_exists(p: &str) -> bool {
    Path::new(p).is_dir()
}

/// Pfad in der Schreibweise, die auf der Festplatte steht (nur wo Groß-/Kleinschreibung egal ist).
pub fn real_case(p: &str) -> String {
    if !CASE_INSENSITIVE {
        return p.to_string();
    }
    let Some(root) = root_of(p) else { return p.to_string() };
    let mut current = if root.starts_with("\\\\") { root.clone() } else { root.to_uppercase() };
    for part in p[root.len()..].split(SEP).filter(|s| !s.is_empty()) {
        let Ok(rd) = std::fs::read_dir(&current) else { return p.to_string() };
        let mut found = None;
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            if eq_ic(&name, part) && e.path().is_dir() {
                found = Some(name);
                break;
            }
        }
        match found {
            Some(name) => current = join(&current, &name),
            None => return p.to_string(),
        }
    }
    current
}

/// Systemordner, die nie als Projekt oder Scan-Ordner hinzugefügt werden dürfen.
pub fn forbidden_roots() -> Vec<String> {
    if cfg!(windows) {
        ["SystemRoot", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432"]
            .iter()
            .filter_map(|v| std::env::var(v).ok())
            .filter(|v| !v.is_empty())
            .map(|v| v.trim_end_matches('\\').to_string())
            .collect()
    } else if cfg!(target_os = "macos") {
        ["/System", "/Library", "/usr", "/bin", "/sbin", "/etc", "/private", "/dev", "/cores"]
            .iter()
            .map(|s| s.to_string())
            .collect()
    } else {
        ["/usr", "/etc", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/boot", "/proc", "/sys", "/dev", "/run", "/snap"]
            .iter()
            .map(|s| s.to_string())
            .collect()
    }
}

/// Liegt der (normalisierte) Pfad in einem Systemordner? Unter Linux sind USB-Laufwerke unter
/// `/run/media/<name>/…` erlaubt (Fedora, openSUSE, Arch), obwohl `/run` sonst gesperrt ist.
pub fn is_system_path(full: &str) -> bool {
    if cfg!(all(unix, not(target_os = "macos"))) && strictly_inside(full, "/run/media") {
        return false;
    }
    forbidden_roots().iter().any(|f| inside(full, f))
}

/// Benutzerordner (`C:\Users\name`, `/Users/name`, `/home/name`), normalisiert.
pub fn home_dir() -> Option<String> {
    let var = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    norm_or_none(&std::env::var(var).ok()?)
}

/// Ordner, die als Scan-Ordner oder Projekt zu weit gefasst sind: Ihre Unterordner sind ganze Benutzerordner,
/// Laufwerke oder Programme. Gilt nur für den Ordner selbst, nicht für das, was darin liegt.
pub fn is_too_wide(full: &str) -> bool {
    let mut list: Vec<String> = Vec::new();
    if cfg!(windows) {
        let drive = std::env::var("SystemDrive").unwrap_or_else(|_| "C:".into());
        list.push(format!("{drive}\\Users"));
        list.extend(std::env::var("ProgramData").ok());
    } else if cfg!(target_os = "macos") {
        list.extend(["/Users", "/Volumes", "/Applications"].map(String::from));
    } else {
        list.extend(["/home", "/media"].map(String::from));
    }
    // Benutzerordner liegen manchmal woanders (z. B. auf einem zweiten Laufwerk)
    if let Some(up) = home_dir().and_then(|h| parent(&h)) {
        list.push(up);
    }
    list.iter().any(|w| same(full, w))
}

/// Ordner direkt im Benutzerordner, die nie über das Programm gelöscht werden (auch deutsche Namen unter Linux).
const PERSONAL_DIRS: [&str; 28] = [
    "Desktop", "Documents", "Downloads", "Pictures", "Music", "Videos", "Movies", "AppData", "Library", "Applications",
    "Public", "Favorites", "Contacts", "Links", "Saved Games", "Searches", "Templates", "Schreibtisch", "Dokumente",
    "Bilder", "Musik", "Öffentlich", "Vorlagen", "snap", "Dropbox", "Nextcloud", "iCloudDrive", "Google Drive",
];

/// Löschschutz: Systemordner, zu weite Ordner, der Benutzerordner selbst (und alles darüber) sowie
/// Dokumente, Desktop, AppData usw. darin, auch in einem OneDrive-Ordner.
pub fn is_protected(full: &str) -> bool {
    if is_system_path(full) || is_too_wide(full) {
        return true;
    }
    let Some(home) = home_dir() else { return false };
    if inside(&home, full) {
        return true;
    }
    let is_onedrive = |p: &str| crate::util::starts_with_ic(&leaf(p), "OneDrive");
    let Some(up) = parent(full) else { return true };
    if same(&up, &home) && is_onedrive(full) {
        return true;
    }
    let in_home = same(&up, &home) || (is_onedrive(&up) && parent(&up).is_some_and(|p| same(&p, &home)));
    in_home && PERSONAL_DIRS.iter().any(|d| eq_ic(d, &leaf(full)))
}

/// Pfad in der Schreibweise eines anderen Systems (unter Windows `/…`, sonst `C:\…` oder `\\Server\…`)
pub fn is_foreign(s: &str) -> bool {
    if cfg!(windows) {
        s.starts_with('/') && !s.starts_with("//")
    } else {
        let b = s.as_bytes();
        s.starts_with("\\\\") || (b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/'))
    }
}

/// Test-NewFolderPath: neu eingegebenen Ordnerpfad prüfen und normalisiert zurückgeben.
pub fn check_new_folder(raw: &str) -> ApiResult<String> {
    let s = raw.trim().trim_matches('"').trim();
    if s.is_empty() {
        return Err(ApiError::new(400, "path_required", "Bitte einen Pfad eingeben."));
    }
    if !looks_absolute(s) {
        return Err(ApiError::new(
            400,
            "path_not_absolute",
            "Bitte einen vollständigen Pfad angeben, z. B. D:\\Projekte\\Mein Projekt.",
        ));
    }
    let Some(full) = normalize(s) else {
        return Err(ApiError::new(400, "path_invalid_chars", "Der Pfad enthält ungültige Zeichen."));
    };
    let root = root_of(&full).unwrap_or_default();
    if same(trim_end_sep(&full), trim_end_sep(&root)) || same(&full, &root) {
        return Err(ApiError::new(
            400,
            "path_is_drive",
            "Ein ganzes Laufwerk (z. B. C:\\) kann nicht hinzugefügt werden. Bitte einen Ordner darin wählen.",
        ));
    }
    if is_system_path(&full) {
        return Err(ApiError::new(400, "path_system", "Systemordner (Windows, Programme) können nicht hinzugefügt werden."));
    }
    if is_too_wide(&full) {
        return Err(ApiError::new(
            400,
            "path_too_wide",
            "Dieser Ordner ist zu weit gefasst: Seine Unterordner sind ganze Benutzerordner, Laufwerke oder Programme. Bitte einen Ordner darin wählen.",
        ));
    }
    if !dir_exists(&full) {
        return Err(ApiError::new(404, "folder_not_found", format!("Der Ordner »{full}« wurde nicht gefunden."))
            .with("path", full.clone()));
    }
    Ok(real_case(&full))
}

/// Ordnername für ein neues Projekt prüfen. None = in Ordnung, sonst (Code, Text).
pub fn folder_name_problem(name: &str) -> Option<(&'static str, &'static str)> {
    if name.trim().is_empty() {
        return Some(("name_empty", "Bitte einen Projektnamen eingeben."));
    }
    if crate::util::ulen(name) > 100 {
        return Some(("name_long", "Der Name darf höchstens 100 Zeichen lang sein."));
    }
    let bad = |c: char| {
        if cfg!(windows) {
            (c as u32) < 32 || matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*')
        } else if cfg!(target_os = "macos") {
            matches!(c, '/' | ':' | '\0')
        } else {
            matches!(c, '/' | '\0')
        }
    };
    if name.chars().any(bad) {
        return Some(("name_chars", "Diese Zeichen sind nicht erlaubt: < > : \" / \\ | ? *"));
    }
    if name.starts_with('.') {
        return Some(("name_dot", "Der Name darf nicht mit einem Punkt beginnen (solche Ordner werden ausgeblendet)."));
    }
    if cfg!(windows) {
        if name.ends_with('.') || name.ends_with(' ') {
            return Some(("name_end", "Der Name darf nicht mit Punkt oder Leerzeichen enden."));
        }
        let stem = name.split('.').next().unwrap_or("").to_ascii_uppercase();
        let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
            || ((stem.starts_with("COM") || stem.starts_with("LPT"))
                && stem.len() == 4
                && stem.as_bytes()[3].is_ascii_digit());
        if reserved {
            return Some(("name_reserved", "Dieser Name ist unter Windows reserviert."));
        }
    }
    None
}

/// Löschschutz und zu weite Ordner (auf allen Systemen)
#[cfg(test)]
mod tests_protect {
    use super::*;

    #[test]
    fn wide_and_protected_folders() {
        let home = home_dir().expect("Benutzerordner");
        let up = parent(&home).expect("Ordner der Benutzer");
        if root_of(&up).as_deref() != Some(up.as_str()) {
            assert_eq!(check_new_folder(&up).unwrap_err().code, "path_too_wide");
        }
        assert!(!is_too_wide(&home), "der eigene Benutzerordner bleibt erlaubt");
        assert!(is_protected(&up) && is_protected(&home));
        for name in ["Documents", "desktop", "Downloads"] {
            let p = join(&home, name);
            assert!(is_protected(&p) || !CASE_INSENSITIVE && name == "desktop", "{p}");
        }
        assert!(is_protected(&join(&join(&home, "OneDrive"), "Documents")));
        assert!(is_protected(&join(&home, "OneDrive")));
        for ok in ["Projekte", "MeinProjekt"] {
            assert!(!is_protected(&join(&home, ok)));
        }
        // Nur direkt im Benutzerordner geschützt
        assert!(!is_protected(&join(&join(&home, "Projekte"), "Documents")));
    }

    #[test]
    fn foreign_paths() {
        assert_eq!(is_foreign("/Users/x/Projekte"), cfg!(windows));
        assert_eq!(is_foreign("D:\\Projekte\\X"), !cfg!(windows));
        assert_eq!(is_foreign("\\\\server\\x\\y"), !cfg!(windows));
        assert!(!is_foreign("kein Pfad"));
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn normalize_windows() {
        assert_eq!(normalize("C:\\a\\b\\").as_deref(), Some("C:\\a\\b"));
        assert_eq!(normalize("C:/a/./b/../c").as_deref(), Some("C:\\a\\c"));
        assert_eq!(normalize("C:\\").as_deref(), Some("C:\\"));
        assert_eq!(normalize("\\\\srv\\share\\x\\").as_deref(), Some("\\\\srv\\share\\x"));
        assert_eq!(normalize("C:\\a<b"), None);
        assert_eq!(norm_or_none("relativ\\pfad"), None);
        // Gerätepfade sind keine Netzfreigaben
        assert_eq!(norm_or_none("\\\\?\\C:\\Windows"), None);
        assert_eq!(norm_or_none("\\\\.\\C:\\Windows"), None);
    }

    #[test]
    fn parents_and_names() {
        assert_eq!(parent("C:\\scan\\Alpha").as_deref(), Some("C:\\scan"));
        assert_eq!(parent("C:\\x").as_deref(), Some("C:\\"));
        assert_eq!(parent("C:\\"), None);
        assert_eq!(leaf("C:\\scan\\Alpha"), "Alpha");
        assert!(inside("c:\\scan\\alpha", "C:\\Scan"));
        assert!(!inside("C:\\scanner", "C:\\scan"));
    }

    #[test]
    fn names() {
        assert_eq!(folder_name_problem("con.txt").map(|p| p.0), Some("name_reserved"));
        assert_eq!(folder_name_problem("a/b").map(|p| p.0), Some("name_chars"));
        assert_eq!(folder_name_problem("x.").map(|p| p.0), Some("name_end"));
        assert_eq!(folder_name_problem("Neu 1"), None);
    }
}

/// Dieselben Regeln für macOS und Linux (laufen in der CI auf beiden Systemen)
#[cfg(all(test, not(windows)))]
mod tests_unix {
    use super::*;

    #[test]
    fn normalize_unix() {
        assert_eq!(normalize("/home/a/b/").as_deref(), Some("/home/a/b"));
        assert_eq!(normalize("/home/a/./b/../c").as_deref(), Some("/home/a/c"));
        assert_eq!(normalize("/").as_deref(), Some("/"));
        assert_eq!(normalize("/home/a\0b"), None);
        // Doppelpunkt, Fragezeichen usw. sind hier erlaubte Zeichen
        assert_eq!(normalize("/home/a:b?").as_deref(), Some("/home/a:b?"));
        assert_eq!(norm_or_none("relativ/pfad"), None);
        assert_eq!(norm_or_none("C:\\Projekte"), None);
    }

    #[test]
    fn parents_and_names() {
        assert_eq!(parent("/home/scan/Alpha").as_deref(), Some("/home/scan"));
        assert_eq!(parent("/home").as_deref(), Some("/"));
        assert_eq!(parent("/"), None);
        assert_eq!(leaf("/home/scan/Alpha"), "Alpha");
        assert_eq!(root_of("/home/x").as_deref(), Some("/"));
        assert!(inside("/home/scan/alpha", "/home/scan"));
        assert!(inside("/home/scan", "/home/scan/"));
        assert!(!inside("/home/scanner", "/home/scan"));
        assert!(strictly_inside("/home/scan/a", "/home/scan"));
        assert!(!strictly_inside("/home/scan", "/home/scan"));
    }

    #[test]
    fn case_rules() {
        // macOS (APFS/HFS+ Standard): Groß/klein egal; Linux: zählt
        let mac = CASE_INSENSITIVE;
        assert_eq!(same("/Users/A/Projekte", "/users/a/projekte"), mac);
        assert_eq!(inside("/home/Scan/x", "/home/scan"), mac);
        assert_eq!(key("/Home/X") == "/home/x", mac);
    }

    #[test]
    fn system_folders() {
        assert!(is_system_path("/usr/local/projekte"));
        assert!(is_system_path("/etc"));
        assert!(is_system_path("/bin/x"));
        assert!(!is_system_path("/home/demo/Projekte"));
        assert!(!is_system_path("/Users/demo/Projekte"));
        assert!(!is_system_path("/usrx"));
        if cfg!(target_os = "macos") {
            assert!(is_system_path("/System/Library"));
            assert!(is_system_path("/Library/Application Support"));
            assert!(!is_system_path("/Volumes/USB/Projekte"));
        } else {
            assert!(is_system_path("/proc/1"));
            assert!(is_system_path("/run/user/1000"));
            // USB-Laufwerke unter /run/media sind erlaubt, /run/media selbst nicht
            assert!(!is_system_path("/run/media/demo/USB/Projekte"));
            assert!(is_system_path("/run/media"));
            assert!(!is_system_path("/media/demo/USB"));
        }
    }

    #[test]
    fn new_folder_checks() {
        assert_eq!(check_new_folder("").unwrap_err().code, "path_required");
        assert_eq!(check_new_folder("Projekte/x").unwrap_err().code, "path_not_absolute");
        assert_eq!(check_new_folder("/").unwrap_err().code, "path_is_drive");
        assert_eq!(check_new_folder("/usr/share").unwrap_err().code, "path_system");
        assert_eq!(check_new_folder("/gibt/es/sicher/nicht").unwrap_err().code, "folder_not_found");
        // Anführungszeichen von „Als Pfad kopieren“ werden entfernt
        let tmp = std::env::temp_dir();
        let tmp = norm_or_none(&tmp.to_string_lossy()).unwrap();
        let quoted = format!("\"{tmp}\"");
        assert!(check_new_folder(&quoted).is_ok());
    }

    #[test]
    fn names() {
        assert_eq!(folder_name_problem("a/b").map(|p| p.0), Some("name_chars"));
        assert_eq!(folder_name_problem(".versteckt").map(|p| p.0), Some("name_dot"));
        // Unter Windows reserviert, hier erlaubt
        assert_eq!(folder_name_problem("con"), None);
        assert_eq!(folder_name_problem("x."), None);
        assert_eq!(folder_name_problem("a:b").map(|p| p.0), if cfg!(target_os = "macos") { Some("name_chars") } else { None });
    }
}
