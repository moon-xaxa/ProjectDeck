//! Alles, was je System anders ist: Ordner/Adressen öffnen, VS Code finden, Startziele ausführen,
//! Papierkorb.

use std::ffi::OsStr;
use std::io;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};

/// Läuft das Programm unter Linux (nicht macOS)? Zur Laufzeit abgefragt, damit der Code überall übersetzt wird.
const LINUX: bool = cfg!(all(unix, not(target_os = "macos")));

/// Ersatz-PATH, falls nach dem Bereinigen nichts übrig bleibt
const DEFAULT_PATH: &str = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";

/// Linux-AppImage: Der AppImage-Starter setzt Variablen (`APPDIR`, `APPIMAGE` …) und stellt Ordner aus dem
/// eingehängten Abbild vor Suchpfade (`PATH`, `LD_LIBRARY_PATH`, `XDG_DATA_DIRS`, GTK-/GIO-Module …).
/// Gestartete Programme (VS Code, Browser, Startziele) würden sonst diese Bibliotheken laden.
/// Ergebnis: Änderungen an der Umgebung, `None` = Variable entfernen. Leer, wenn nicht im AppImage.
pub fn appimage_env_fixes(vars: &[(String, String)]) -> Vec<(String, Option<String>)> {
    let get = |k: &str| vars.iter().find(|(n, _)| n == k).map(|(_, v)| v.as_str());
    let (Some(appdir), Some(_)) = (get("APPDIR"), get("APPIMAGE")) else { return Vec::new() };
    let appdir = appdir.trim_end_matches('/');
    if !appdir.starts_with('/') || appdir.len() < 2 {
        return Vec::new();
    }
    let prefix = format!("{appdir}/");
    let inside = |e: &str| e == appdir || e.starts_with(&prefix);
    let mut out = Vec::new();
    for (k, v) in vars {
        if ["APPDIR", "APPIMAGE", "ARGV0", "OWD"].contains(&k.as_str()) {
            out.push((k.clone(), None));
            continue;
        }
        let entries: Vec<&str> = v.split(':').filter(|e| !e.is_empty()).collect();
        let kept: Vec<&str> = entries.iter().copied().filter(|e| !inside(e)).collect();
        if kept.len() == entries.len() {
            continue; // nichts aus dem AppImage
        }
        let value = if !kept.is_empty() {
            Some(kept.join(":"))
        } else if k == "PATH" {
            Some(DEFAULT_PATH.to_string())
        } else {
            None
        };
        out.push((k.clone(), value));
    }
    out
}

/// Linux-AppImage: Der Starter wechselt in das eingehängte Abbild. Gestartete Programme bekommen stattdessen den
/// Benutzerordner als Arbeitsordner; sie hielten sonst das Abbild fest. None, wenn nicht im AppImage.
pub fn appimage_work_dir(vars: &[(String, String)]) -> Option<PathBuf> {
    let get = |k: &str| vars.iter().find(|(n, _)| n == k).map(|(_, v)| v.as_str());
    get("APPDIR").and(get("APPIMAGE"))?;
    Some(PathBuf::from(get("HOME").filter(|h| h.starts_with('/')).unwrap_or("/")))
}

/// Befehl mit den angegebenen Änderungen an der Umgebung.
pub fn command_with(program: impl AsRef<OsStr>, fixes: &[(String, Option<String>)]) -> Command {
    let mut cmd = Command::new(program);
    for (k, v) in fixes {
        match v {
            Some(v) => cmd.env(k, v),
            None => cmd.env_remove(k),
        };
    }
    cmd
}

/// Neuer Prozess; unter Linux ohne Umgebung und Arbeitsordner des AppImage (appimage_env_fixes, appimage_work_dir).
fn command(program: impl AsRef<OsStr>) -> Command {
    if LINUX {
        let vars: Vec<(String, String)> =
            std::env::vars_os().filter_map(|(k, v)| Some((k.into_string().ok()?, v.into_string().ok()?))).collect();
        let mut cmd = command_with(program, &appimage_env_fixes(&vars));
        if let Some(dir) = appimage_work_dir(&vars).filter(|d| d.is_dir()) {
            cmd.current_dir(dir);
        }
        cmd
    } else {
        Command::new(program)
    }
}

/// Datei, Ordner oder Adresse mit dem Standardprogramm öffnen (wie Doppelklick).
/// Unter Linux selbst über xdg-open bzw. gio, damit die bereinigte Umgebung gilt.
fn open_detached(target: &str) -> io::Result<()> {
    if LINUX {
        for (prog, args) in [("xdg-open", &[][..]), ("gio", &["open"][..])] {
            if let Some(p) = which(&[prog]) {
                detach(command(p).args(args).arg(target).spawn()?);
                return Ok(());
            }
        }
    }
    open::that_detached(target)
}

/// Kindprozess im Hintergrund abwarten, damit unter macOS/Linux keine Zombie-Prozesse bleiben.
fn detach(child: Child) {
    let mut child = child;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
}

/// Ordner im Explorer/Finder/Dateimanager öffnen.
pub fn open_folder(path: &str) -> io::Result<()> {
    #[cfg(windows)]
    {
        let root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
        let explorer = Path::new(&root).join("explorer.exe");
        // Immer in Anführungszeichen (wie server.ps1): explorer.exe trennt sonst an Kommas
        use std::os::windows::process::CommandExt;
        detach(Command::new(explorer).raw_arg(format!("\"{path}\"")).spawn()?);
        Ok(())
    }
    #[cfg(not(windows))]
    {
        open_detached(path)
    }
}

/// Webadresse im Standardbrowser öffnen.
pub fn open_url(url: &str) -> io::Result<()> {
    open_detached(url)
}

/// Pfad aus einer file:-Adresse (wie Uri.LocalPath).
pub fn file_url_to_path(url: &str) -> String {
    let rest = &url[5..]; // "file:" abschneiden
    let decoded = crate::util::percent_decode(rest, false);
    #[cfg(windows)]
    {
        let s = decoded.replace('/', "\\");
        if let Some(r) = s.strip_prefix("\\\\\\") {
            return r.to_string(); // file:///C:/x -> C:\x
        }
        if s.starts_with("\\\\") {
            return s; // file://server/share -> \\server\share
        }
        s
    }
    #[cfg(not(windows))]
    {
        let s = decoded.as_str();
        if let Some(r) = s.strip_prefix("//") {
            // file:///home/x -> /home/x, file://localhost/home/x -> /home/x
            return match r.find('/') {
                Some(i) => r[i..].to_string(),
                None => format!("/{r}"),
            };
        }
        s.to_string()
    }
}

/// Programm im PATH suchen.
fn which(names: &[&str]) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path) {
        for n in names {
            let p = dir.join(n);
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

/// VS Code finden. None, wenn es nicht installiert ist.
pub fn find_vscode() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        let mut candidates: Vec<PathBuf> = Vec::new();
        for var in ["LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)"] {
            if let Ok(base) = std::env::var(var) {
                candidates.push(Path::new(&base).join("Programs\\Microsoft VS Code\\Code.exe"));
                candidates.push(Path::new(&base).join("Microsoft VS Code\\Code.exe"));
            }
        }
        for hive in [winreg::enums::HKEY_CURRENT_USER, winreg::enums::HKEY_LOCAL_MACHINE] {
            let key = winreg::RegKey::predef(hive)
                .open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\Code.exe");
            if let Ok(k) = key {
                if let Ok(v) = k.get_value::<String, _>("") {
                    candidates.push(PathBuf::from(v.trim_matches('"')));
                }
            }
        }
        let cmd = which(&["code.cmd", "code.exe"]);
        if let Some(c) = &cmd {
            // …\Microsoft VS Code\bin\code.cmd -> …\Microsoft VS Code\Code.exe
            if let Some(base) = c.parent().and_then(Path::parent) {
                candidates.push(base.join("Code.exe"));
            }
        }
        candidates.into_iter().find(|c| c.is_file()).or(cmd)
    }
    #[cfg(target_os = "macos")]
    {
        let mut apps = vec![PathBuf::from("/Applications/Visual Studio Code.app")];
        if let Some(home) = std::env::var_os("HOME") {
            apps.push(Path::new(&home).join("Applications/Visual Studio Code.app"));
        }
        if let Some(app) = apps.into_iter().find(|c| c.is_dir()) {
            return Some(app);
        }
        // Aus dem Finder gestartete Apps haben nur einen kurzen PATH: Homebrew-Ordner selbst durchsuchen
        let mut clis: Vec<PathBuf> = which(&["code"]).into_iter().collect();
        clis.extend(["/opt/homebrew/bin/code", "/usr/local/bin/code"].map(PathBuf::from));
        if let Some(cli) = clis.into_iter().find(|c| c.is_file()) {
            // Verweis in ein App-Paket (Homebrew-Cask, „Shell Command: Install 'code'“): lieber das Paket starten
            return Some(std::fs::canonicalize(&cli).ok().and_then(|r| app_bundle_of(&r)).unwrap_or(cli));
        }
        spotlight_vscode()
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        which(&["code", "code-oss", "codium"])
            .or_else(|| ["/usr/bin/code", "/snap/bin/code"].iter().map(PathBuf::from).find(|p| p.is_file()))
    }
}

/// App-Paket (`….app`), in dem eine Datei liegt, z. B. das `code`-Skript von VS Code.
pub fn app_bundle_of(path: &Path) -> Option<PathBuf> {
    path.ancestors()
        .skip(1)
        .find(|a| a.extension().map(|e| e.eq_ignore_ascii_case("app")).unwrap_or(false))
        .map(Path::to_path_buf)
}

/// VS Code über Spotlight suchen (liegt es an einem anderen Ort, z. B. in Downloads).
#[cfg(target_os = "macos")]
fn spotlight_vscode() -> Option<PathBuf> {
    let out = Command::new("/usr/bin/mdfind").arg("kMDItemCFBundleIdentifier == 'com.microsoft.VSCode'").output().ok()?;
    String::from_utf8_lossy(&out.stdout).lines().map(PathBuf::from).find(|p| p.is_dir())
}

/// Projektordner in VS Code öffnen.
pub fn open_in_vscode(code: &Path, folder: &str) -> io::Result<()> {
    #[cfg(target_os = "macos")]
    if code.extension().map(|e| e == "app").unwrap_or(false) {
        detach(Command::new("open").arg("-a").arg(code).arg(folder).spawn()?);
        return Ok(());
    }
    let mut cmd = command(code);
    cmd.arg(folder);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let is_cmd = code.extension().map(|e| e.eq_ignore_ascii_case("cmd")).unwrap_or(false);
        if is_cmd {
            cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: kein Konsolenfenster für code.cmd
        }
    }
    detach(cmd.spawn()?);
    Ok(())
}

/// Startdatei ausführen (bereits geprüft: liegt im Projekt und existiert).
pub fn run_start_file(project: &str, file: &str) -> io::Result<()> {
    let path = Path::new(file);
    let dir = path.parent().unwrap_or(Path::new(project));
    let ext = path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
        match ext.as_str() {
            "ps1" => {
                // Sonst öffnet Windows .ps1-Dateien nur im Editor
                let ps = Path::new(&root).join("System32\\WindowsPowerShell\\v1.0\\powershell.exe");
                let child = Command::new(ps)
                    .current_dir(project)
                    .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"])
                    .arg(file)
                    .creation_flags(0x0000_0010) // CREATE_NEW_CONSOLE
                    .spawn()?;
                detach(child);
            }
            "bat" | "cmd" => {
                // Doppelte Anführungszeichen: cmd /c entfernt das äußere Paar
                let cmd = Path::new(&root).join("System32\\cmd.exe");
                let child = Command::new(cmd)
                    .current_dir(dir)
                    .raw_arg(format!("/c \"\"{file}\"\""))
                    .creation_flags(0x0000_0010)
                    .spawn()?;
                detach(child);
            }
            "exe" => {
                detach(Command::new(file).current_dir(dir).creation_flags(0x0000_0010).spawn()?);
            }
            _ => open_detached(file)?, // .lnk, index.html usw.: wie Doppelklick
        }
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        match ext.as_str() {
            // Skripte im Terminal, damit Ausgaben sichtbar sind
            "sh" => detach(Command::new("open").args(["-a", "Terminal"]).arg(file).spawn()?),
            _ => open_detached(file)?, // .command, .app, index.html
        }
        let _ = dir;
        Ok(())
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        use std::os::unix::fs::PermissionsExt;
        if ext == "desktop" {
            return launch_desktop_file(file, dir);
        }
        let executable = std::fs::metadata(file).map(|m| m.permissions().mode() & 0o111 != 0).unwrap_or(false);
        if ext == "sh" || (executable && ext != "html") {
            // In einem Terminal starten, damit Ausgaben sichtbar sind
            let run: Vec<String> = if ext == "sh" && !executable {
                vec!["sh".into(), file.into()]
            } else {
                vec![file.into()]
            };
            return spawn_in_terminal(dir, &run);
        }
        open_detached(file)
    }
}

/// Befehl in einem Terminal starten, wenn eins da ist, sonst direkt.
#[cfg(all(unix, not(target_os = "macos")))]
fn spawn_in_terminal(dir: &Path, run: &[String]) -> io::Result<()> {
    for (term, flag) in [("x-terminal-emulator", "-e"), ("gnome-terminal", "--"), ("konsole", "-e"), ("xterm", "-e")] {
        if let Some(t) = which(&[term]) {
            detach(command(t).current_dir(dir).arg(flag).args(run).spawn()?);
            return Ok(());
        }
    }
    detach(command(&run[0]).args(&run[1..]).current_dir(dir).spawn()?);
    Ok(())
}

/// `.desktop`-Datei starten wie ein Programmstarter: `Exec` ausführen (im Terminal bei `Terminal=true`,
/// im Ordner `Path`), `Type=Link` öffnet die Adresse. Mit dem Standardprogramm geöffnet würde die Datei
/// meist nur im Texteditor landen. Ohne `Exec` (z. B. `DBusActivatable`) übernimmt `gio launch`.
#[cfg(all(unix, not(target_os = "macos")))]
fn launch_desktop_file(file: &str, dir: &Path) -> io::Result<()> {
    let invalid = |m: &str| io::Error::new(io::ErrorKind::InvalidData, m.to_string());
    let text = std::fs::read_to_string(file)?;
    let entry = parse_desktop_entry(&text, file).ok_or_else(|| invalid("Keine gültige .desktop-Datei"))?;
    match entry.kind.as_str() {
        "Link" => open_detached(entry.url.as_deref().ok_or_else(|| invalid("Verknüpfung ohne URL"))?),
        "Application" => {
            let dir = entry.path.as_deref().map(Path::new).filter(|p| p.is_dir()).unwrap_or(dir);
            if entry.exec.is_empty() {
                let gio = which(&["gio"]).ok_or_else(|| invalid("Startdatei ohne Exec"))?;
                detach(command(gio).arg("launch").arg(file).current_dir(dir).spawn()?);
                return Ok(());
            }
            if entry.terminal {
                return spawn_in_terminal(dir, &entry.exec);
            }
            detach(command(&entry.exec[0]).args(&entry.exec[1..]).current_dir(dir).spawn()?);
            Ok(())
        }
        other => Err(invalid(&format!("Nicht startbar (Type={other})"))),
    }
}

/// Inhalt einer `.desktop`-Datei (nur die Gruppe `[Desktop Entry]`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DesktopEntry {
    /// `Type`: Application, Link oder Directory
    pub kind: String,
    /// `Exec` als fertige Argumentliste (Platzhalter ersetzt); leer, wenn es kein `Exec` gibt
    pub exec: Vec<String>,
    pub terminal: bool,
    pub path: Option<String>,
    pub url: Option<String>,
}

/// `.desktop`-Datei lesen (Desktop Entry Specification). `file` ersetzt den Platzhalter `%k`.
/// None, wenn die Gruppe fehlt oder `Exec` nicht zerlegt werden kann.
pub fn parse_desktop_entry(text: &str, file: &str) -> Option<DesktopEntry> {
    let mut in_group = false;
    let mut found = false;
    let mut keys: Vec<(String, String)> = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if line.starts_with('[') {
            in_group = line == "[Desktop Entry]";
            found |= in_group;
            continue;
        }
        if !in_group {
            continue;
        }
        if let Some((k, v)) = line.split_once('=') {
            let k = k.trim();
            // übersetzte Schlüssel (Name[de]) nicht nötig; der erste Eintrag gilt
            if !k.contains('[') && !keys.iter().any(|(n, _)| n == k) {
                keys.push((k.to_string(), unescape_desktop_value(v.trim_start())));
            }
        }
    }
    if !found {
        return None;
    }
    let get = |k: &str| keys.iter().find(|(n, _)| n == k).map(|(_, v)| v.as_str());
    let exec = match get("Exec") {
        Some(e) if !e.trim().is_empty() => split_exec(e, file, get("Name").unwrap_or(""), get("Icon"))?,
        _ => Vec::new(),
    };
    Some(DesktopEntry {
        kind: get("Type").unwrap_or("Application").to_string(),
        exec,
        terminal: get("Terminal").map(|t| t.trim() == "true").unwrap_or(false),
        path: get("Path").filter(|p| !p.trim().is_empty()).map(str::to_string),
        url: get("URL").filter(|u| !u.trim().is_empty()).map(str::to_string),
    })
}

/// Escapes in Werten: `\s` Leerzeichen, `\n`, `\t`, `\r`, `\\`. Andere (z. B. `\"` in `Exec`) bleiben stehen.
fn unescape_desktop_value(v: &str) -> String {
    let mut out = String::with_capacity(v.len());
    let mut chars = v.chars();
    while let Some(c) = chars.next() {
        if c != '\\' {
            out.push(c);
            continue;
        }
        match chars.next() {
            Some('s') => out.push(' '),
            Some('n') => out.push('\n'),
            Some('t') => out.push('\t'),
            Some('r') => out.push('\r'),
            Some('\\') => out.push('\\'),
            Some(o) => {
                out.push('\\');
                out.push(o);
            }
            None => out.push('\\'),
        }
    }
    out
}

/// `Exec` in Argumente zerlegen: Leerzeichen trennen, "…" fasst zusammen (darin `\"`, `` \` ``, `\$`, `\\`).
/// Platzhalter: Dateien/Adressen (`%f %F %u %U` …) fallen weg, weil nichts übergeben wird; `%i` → `--icon`,
/// `%c` → Name, `%k` → Pfad der Datei, `%%` → `%`. None bei offenem Anführungszeichen.
pub fn split_exec(exec: &str, file: &str, name: &str, icon: Option<&str>) -> Option<Vec<String>> {
    let mut tokens: Vec<String> = Vec::new();
    let mut cur = String::new();
    let mut has_token = false;
    let mut quoted = false;
    let mut chars = exec.chars();
    while let Some(c) = chars.next() {
        if quoted {
            match c {
                '"' => quoted = false,
                '\\' => match chars.next() {
                    Some(e @ ('"' | '`' | '$' | '\\')) => cur.push(e),
                    Some(o) => {
                        cur.push('\\');
                        cur.push(o);
                    }
                    None => return None,
                },
                _ => cur.push(c),
            }
        } else if c == '"' {
            quoted = true;
            has_token = true;
        } else if c == ' ' || c == '\t' {
            if has_token {
                tokens.push(std::mem::take(&mut cur));
                has_token = false;
            }
        } else {
            cur.push(c);
            has_token = true;
        }
    }
    if quoted {
        return None;
    }
    if has_token {
        tokens.push(cur);
    }
    let mut out = Vec::new();
    for t in tokens {
        match t.as_str() {
            "%f" | "%F" | "%u" | "%U" | "%d" | "%D" | "%n" | "%N" | "%v" | "%m" => {}
            "%i" => {
                if let Some(i) = icon.filter(|i| !i.is_empty()) {
                    out.push("--icon".to_string());
                    out.push(i.to_string());
                }
            }
            _ => out.push(expand_field_codes(&t, file, name)),
        }
    }
    if out.is_empty() {
        return None;
    }
    Some(out)
}

/// Platzhalter mitten in einem Argument ersetzen bzw. entfernen.
fn expand_field_codes(t: &str, file: &str, name: &str) -> String {
    let mut out = String::with_capacity(t.len());
    let mut chars = t.chars();
    while let Some(c) = chars.next() {
        if c != '%' {
            out.push(c);
            continue;
        }
        match chars.next() {
            Some('%') => out.push('%'),
            Some('c') => out.push_str(name),
            Some('k') => out.push_str(file),
            Some(_) => {} // %f, %u, %i … mitten im Wort: weglassen
            None => out.push('%'),
        }
    }
    out
}

/// Startkandidaten: passt der Dateiname zu den Startdateien dieses Systems?
pub fn is_start_candidate(name: &str, path: &Path) -> bool {
    let lower = name.to_lowercase();
    if lower == "index.html" {
        return true;
    }
    if cfg!(windows) {
        [".bat", ".cmd", ".ps1", ".lnk", ".exe"].iter().any(|e| lower.ends_with(e))
    } else if cfg!(target_os = "macos") {
        [".command", ".sh", ".app"].iter().any(|e| lower.ends_with(e))
    } else {
        if [".sh", ".desktop"].iter().any(|e| lower.ends_with(e)) {
            return true;
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if let Ok(m) = std::fs::metadata(path) {
                return m.is_file() && m.permissions().mode() & 0o111 != 0;
            }
        }
        let _ = path;
        false
    }
}

/// Kennung eines Ordners, die beim Umbenennen und beim Verschieben auf demselben Laufwerk gleich bleibt:
/// Nummer des Ordners im Dateisystem plus Erstelldatum (gegen wiederverwendete Nummern).
/// None, wenn es keine verlässliche gibt (z. B. FAT/exFAT, Netzlaufwerk, Dateisystem ohne Erstelldatum).
pub fn folder_id(path: &str) -> Option<String> {
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::Storage::FileSystem::{
            GetFileInformationByHandle, GetVolumeInformationByHandleW, BY_HANDLE_FILE_INFORMATION, FILE_FLAG_BACKUP_SEMANTICS,
        };
        // Zugriff 0: nur Angaben lesen, stört kein anderes Programm. BACKUP_SEMANTICS: nötig, um Ordner zu öffnen
        let dir = std::fs::OpenOptions::new().access_mode(0).custom_flags(FILE_FLAG_BACKUP_SEMANTICS).open(path).ok()?;
        let handle = dir.as_raw_handle();
        let mut fs_name = [0u16; 32];
        // SAFETY: gültiger Handle (dir lebt noch), Puffer mit passender Länge, übrige Zeiger dürfen null sein.
        let ok = unsafe {
            GetVolumeInformationByHandleW(
                handle,
                std::ptr::null_mut(),
                0,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                fs_name.as_mut_ptr(),
                fs_name.len() as u32,
            )
        };
        let len = fs_name.iter().position(|&c| c == 0).unwrap_or(fs_name.len());
        if ok == 0 || String::from_utf16_lossy(&fs_name[..len]) != "NTFS" {
            return None;
        }
        // SAFETY: reine Zahlenstruktur, lauter Nullen sind gültig.
        let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
        // SAFETY: gültiger Handle und Zeiger auf eine Struktur der erwarteten Größe.
        if unsafe { GetFileInformationByHandle(handle, &mut info) } == 0 {
            return None;
        }
        Some(format!(
            "ntfs:{:08x}:{:08x}{:08x}:{:08x}{:08x}",
            info.dwVolumeSerialNumber,
            info.nFileIndexHigh,
            info.nFileIndexLow,
            info.ftCreationTime.dwHighDateTime,
            info.ftCreationTime.dwLowDateTime
        ))
    }
    #[cfg(not(windows))]
    {
        use std::os::unix::fs::MetadataExt;
        let m = std::fs::metadata(path).ok()?;
        let born = m.created().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?;
        // Ohne Gerätenummer: Sie kann sich bei jedem Neustart ändern
        Some(format!("unix:{:x}:{:x}", m.ino(), born.as_nanos()))
    }
}

/// Gesamtgröße eines Ordners in Bytes (Verknüpfungen werden nicht verfolgt).
pub fn folder_size(path: &str) -> u64 {
    let mut total = 0u64;
    let mut stack = vec![PathBuf::from(path)];
    while let Some(dir) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            let Ok(m) = e.metadata() else { continue };
            if m.file_type().is_symlink() {
                continue;
            }
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                if m.file_attributes() & 0x400 != 0 && m.is_dir() {
                    continue;
                }
            }
            if m.is_dir() {
                stack.push(e.path());
            } else {
                total += m.len();
            }
        }
    }
    total
}

/// Größe des Papierkorbs für das Laufwerk des Pfads: Some(0) = Papierkorb aus oder nicht vorhanden,
/// Some(n) = höchstens n Bytes, None = unbekannt (oder nicht Windows).
pub fn recycle_bin_limit(path: &str) -> Option<u64> {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Storage::FileSystem::{GetDriveTypeW, GetVolumeNameForVolumeMountPointW};
        const DRIVE_FIXED: u32 = 3;
        let root = crate::paths::root_of(path)?;
        let mut wide: Vec<u16> = root.encode_utf16().collect();
        if wide.last() != Some(&(b'\\' as u16)) {
            wide.push(b'\\' as u16); // GetDriveTypeW braucht den abschließenden Trenner
        }
        wide.push(0);
        // Nur feste Laufwerke haben einen Papierkorb. Auf USB-Sticks, Netzlaufwerken und Freigaben
        // würde "in den Papierkorb" endgültig löschen.
        // SAFETY: Zeiger auf einen gültigen, nullterminierten Puffer.
        if unsafe { GetDriveTypeW(wide.as_ptr()) } != DRIVE_FIXED {
            return Some(0);
        }
        let mut buf = [0u16; 64];
        // SAFETY: Zeiger auf gültige, nullterminierte Puffer; Länge stimmt.
        let ok = unsafe { GetVolumeNameForVolumeMountPointW(wide.as_ptr(), buf.as_mut_ptr(), buf.len() as u32) };
        if ok == 0 {
            return None;
        }
        let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        let volume = String::from_utf16_lossy(&buf[..len]); // \\?\Volume{GUID}\
        let start = volume.find('{')?;
        let end = volume.find('}')?;
        let guid = &volume[start..=end];
        let key = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER)
            .open_subkey(format!("Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\BitBucket\\Volume\\{guid}"))
            .ok()?;
        if key.get_value::<u32, _>("NukeOnDelete").map(|v| v == 1).unwrap_or(false) {
            return Some(0);
        }
        key.get_value::<u32, _>("MaxCapacity").ok().map(|mb| mb as u64 * 1024 * 1024)
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        None
    }
}

/// Ordner in den Papierkorb verschieben.
pub fn move_to_trash(path: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        // Standard wäre über den Finder (AppleScript): braucht eine Extra-Erlaubnis, die die App nicht anfragt
        use trash::macos::{DeleteMethod, TrashContextExtMacos};
        let mut ctx = trash::TrashContext::default();
        ctx.set_delete_method(DeleteMethod::NsFileManager);
        ctx.delete(path).map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "macos"))]
    {
        trash::delete(path).map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vars(list: &[(&str, &str)]) -> Vec<(String, String)> {
        list.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    fn fix<'a>(fixes: &'a [(String, Option<String>)], key: &str) -> Option<&'a Option<String>> {
        fixes.iter().find(|(k, _)| k == key).map(|(_, v)| v)
    }

    #[test]
    fn appimage_env_only_inside_appimage() {
        let v = vars(&[("PATH", "/tmp/.mount_x/usr/bin:/usr/bin"), ("APPDIR", "/tmp/.mount_x")]);
        assert!(appimage_env_fixes(&v).is_empty(), "ohne APPIMAGE nichts ändern");
        assert!(appimage_env_fixes(&vars(&[("PATH", "/usr/bin")])).is_empty());
    }

    #[test]
    fn appimage_env_strips_appdir_entries() {
        let v = vars(&[
            ("APPIMAGE", "/home/a/ProjectDeck.AppImage"),
            ("APPDIR", "/tmp/.mount_PrjAbc/"),
            ("ARGV0", "./ProjectDeck.AppImage"),
            ("OWD", "/home/a"),
            ("PATH", "/tmp/.mount_PrjAbc/usr/bin:/home/a/.local/bin:/usr/bin"),
            ("LD_LIBRARY_PATH", "/tmp/.mount_PrjAbc/usr/lib:/tmp/.mount_PrjAbc/usr/lib/x86_64-linux-gnu"),
            ("XDG_DATA_DIRS", "/tmp/.mount_PrjAbc/usr/share:/usr/local/share:/usr/share"),
            ("GDK_PIXBUF_MODULE_FILE", "/tmp/.mount_PrjAbc/usr/lib/gdk-pixbuf/loaders.cache"),
            ("GSETTINGS_SCHEMA_DIR", "/tmp/.mount_PrjAbc/usr/share/glib-2.0/schemas/"),
            ("HOME", "/home/a"),
            ("OTHER", "/tmp/.mount_PrjAbcd/usr/bin"), // ähnlicher Name, anderer Ordner
            ("NOTE", "--x=/tmp/.mount_PrjAbc/y"),     // AppDir nur mitten im Text: unverändert
        ]);
        let f = appimage_env_fixes(&v);
        for k in ["APPIMAGE", "APPDIR", "ARGV0", "OWD", "LD_LIBRARY_PATH", "GDK_PIXBUF_MODULE_FILE", "GSETTINGS_SCHEMA_DIR"] {
            assert_eq!(fix(&f, k), Some(&None), "{k} sollte entfernt werden");
        }
        assert_eq!(fix(&f, "PATH"), Some(&Some("/home/a/.local/bin:/usr/bin".to_string())));
        assert_eq!(fix(&f, "XDG_DATA_DIRS"), Some(&Some("/usr/local/share:/usr/share".to_string())));
        for k in ["HOME", "OTHER", "NOTE"] {
            assert_eq!(fix(&f, k), None, "{k} sollte bleiben");
        }
    }

    #[test]
    fn appimage_env_path_never_empty() {
        let v = vars(&[("APPIMAGE", "/a.AppImage"), ("APPDIR", "/tmp/.mount_q"), ("PATH", "/tmp/.mount_q/usr/bin")]);
        assert_eq!(fix(&appimage_env_fixes(&v), "PATH"), Some(&Some(DEFAULT_PATH.to_string())));
    }

    #[test]
    fn appimage_work_dir_is_home() {
        let image = [("APPIMAGE", "/home/a/P.AppImage"), ("APPDIR", "/tmp/.mount_q")];
        assert_eq!(appimage_work_dir(&vars(&[image[0], image[1], ("HOME", "/home/a")])), Some(PathBuf::from("/home/a")));
        assert_eq!(appimage_work_dir(&vars(&image)), Some(PathBuf::from("/")), "ohne HOME");
        assert_eq!(appimage_work_dir(&vars(&[("HOME", "/home/a")])), None, "nicht im AppImage");
        assert_eq!(appimage_work_dir(&vars(&[image[1], ("HOME", "/home/a")])), None, "APPDIR allein genügt nicht");
    }

    #[test]
    fn command_with_applies_fixes() {
        let fixes = vec![("PATH".to_string(), Some("/usr/bin".to_string())), ("APPDIR".to_string(), None)];
        let cmd = command_with("prog", &fixes);
        let envs: Vec<(String, Option<String>)> = cmd
            .get_envs()
            .map(|(k, v)| (k.to_string_lossy().into_owned(), v.map(|v| v.to_string_lossy().into_owned())))
            .collect();
        assert!(envs.contains(&("PATH".to_string(), Some("/usr/bin".to_string()))));
        assert!(envs.contains(&("APPDIR".to_string(), None)));
    }

    #[test]
    fn desktop_entry_basic() {
        let text = "# Kommentar\n[Desktop Entry]\nType=Application\nName=Mein Tool\nName[de]=Mein Werkzeug\n\
                    Exec=/opt/tool/run --open %U\nTerminal=true\nPath=/opt/tool\nIcon=tool\n\n\
                    [Desktop Action neu]\nExec=/falsch\n";
        let e = parse_desktop_entry(text, "/p/start.desktop").unwrap();
        assert_eq!(e.kind, "Application");
        assert_eq!(e.exec, ["/opt/tool/run", "--open"]);
        assert!(e.terminal);
        assert_eq!(e.path.as_deref(), Some("/opt/tool"));
        assert_eq!(e.url, None);
    }

    #[test]
    fn desktop_entry_quotes_and_escapes() {
        // in der Datei: \\" -> nach dem Lesen \" -> im Argument "
        let text = "[Desktop Entry]\nExec=sh -c \"echo \\\\\"hi\\\\\" > out.txt\" %f\n";
        let e = parse_desktop_entry(text, "/p/a.desktop").unwrap();
        assert_eq!(e.kind, "Application", "Type fehlt: Application");
        assert_eq!(e.exec, ["sh", "-c", "echo \"hi\" > out.txt"]);
        assert!(!e.terminal);
        let e = parse_desktop_entry("[Desktop Entry]\nExec=\"/opt/My App/bin/app\"\\s--flag\n", "/p/b.desktop").unwrap();
        assert_eq!(e.exec, ["/opt/My App/bin/app", "--flag"]);
    }

    #[test]
    fn desktop_entry_field_codes() {
        assert_eq!(
            split_exec("app %i --name=%c --file %k 100%% %F", "/p/x.desktop", "Name", Some("ic")).unwrap(),
            ["app", "--icon", "ic", "--name=Name", "--file", "/p/x.desktop", "100%"]
        );
        assert_eq!(split_exec("app %i", "/p/x.desktop", "", None).unwrap(), ["app"]);
        assert_eq!(split_exec("app \"offen", "/p/x.desktop", "", None), None);
        assert_eq!(split_exec("%U", "/p/x.desktop", "", None), None);
    }

    #[test]
    fn desktop_entry_link_and_invalid() {
        let e = parse_desktop_entry("[Desktop Entry]\nType=Link\nURL=https://example.org\n", "/p/l.desktop").unwrap();
        assert_eq!(e.kind, "Link");
        assert!(e.exec.is_empty());
        assert_eq!(e.url.as_deref(), Some("https://example.org"));
        assert_eq!(parse_desktop_entry("Exec=app\n", "/p/x.desktop"), None, "ohne [Desktop Entry]");
        let e = parse_desktop_entry("[Desktop Entry]\nType=Application\nDBusActivatable=true\n", "/p/d.desktop").unwrap();
        assert!(e.exec.is_empty(), "ohne Exec: gio launch übernimmt");
    }

    #[test]
    fn app_bundle_from_cli_path() {
        let p = Path::new("/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code");
        assert_eq!(app_bundle_of(p), Some(PathBuf::from("/Applications/Visual Studio Code.app")));
        assert_eq!(app_bundle_of(Path::new("/opt/homebrew/bin/code")), None);
    }

    /// Echter Start: .desktop-Datei mit Exec und Path schreibt eine Datei in ihren Arbeitsordner.
    #[cfg(all(unix, not(target_os = "macos")))]
    #[test]
    fn desktop_start_target_runs() {
        let dir = std::env::temp_dir().join(format!("projectdeck-desktop-{}", std::process::id()));
        let work = dir.join("arbeit");
        std::fs::create_dir_all(&work).unwrap();
        let file = dir.join("start.desktop");
        std::fs::write(
            &file,
            format!(
                "[Desktop Entry]\nType=Application\nName=Test\nExec=sh -c \"echo gestartet > marker.txt\" %U\nPath={}\nTerminal=false\n",
                work.display()
            ),
        )
        .unwrap();
        run_start_file(&dir.to_string_lossy(), &file.to_string_lossy()).unwrap();
        let marker = work.join("marker.txt");
        let end = std::time::Instant::now() + std::time::Duration::from_secs(10);
        while !marker.exists() && std::time::Instant::now() < end {
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        let text = std::fs::read_to_string(&marker).unwrap_or_default();
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(text.trim(), "gestartet");
    }
}
