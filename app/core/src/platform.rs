//! Alles, was je System anders ist: Ordner/Adressen öffnen, VS Code finden, Startziele ausführen,
//! Papierkorb.

use std::io;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};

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
        detach(Command::new(explorer).arg(path).spawn()?);
        Ok(())
    }
    #[cfg(not(windows))]
    {
        open::that_detached(path)
    }
}

/// Webadresse im Standardbrowser öffnen.
pub fn open_url(url: &str) -> io::Result<()> {
    open::that_detached(url)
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
        let mut candidates = vec![PathBuf::from("/Applications/Visual Studio Code.app")];
        if let Some(home) = std::env::var_os("HOME") {
            candidates.push(Path::new(&home).join("Applications/Visual Studio Code.app"));
        }
        candidates.into_iter().find(|c| c.is_dir()).or_else(|| which(&["code"]))
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        which(&["code", "code-oss", "codium"])
            .or_else(|| ["/usr/bin/code", "/snap/bin/code"].iter().map(PathBuf::from).find(|p| p.is_file()))
    }
}

/// Projektordner in VS Code öffnen.
pub fn open_in_vscode(code: &Path, folder: &str) -> io::Result<()> {
    #[cfg(target_os = "macos")]
    if code.extension().map(|e| e == "app").unwrap_or(false) {
        detach(Command::new("open").arg("-a").arg(code).arg(folder).spawn()?);
        return Ok(());
    }
    let mut cmd = Command::new(code);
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
            _ => open::that_detached(file)?, // .lnk, index.html usw.: wie Doppelklick
        }
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        match ext.as_str() {
            // Skripte im Terminal, damit Ausgaben sichtbar sind
            "sh" => detach(Command::new("open").args(["-a", "Terminal"]).arg(file).spawn()?),
            _ => open::that_detached(file)?, // .command, .app, index.html
        }
        let _ = dir;
        Ok(())
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        use std::os::unix::fs::PermissionsExt;
        let executable = std::fs::metadata(file).map(|m| m.permissions().mode() & 0o111 != 0).unwrap_or(false);
        if ext == "sh" || (executable && ext != "desktop" && ext != "html") {
            // In einem Terminal starten, wenn eins da ist, sonst direkt
            let run: Vec<String> = if ext == "sh" && !executable {
                vec!["sh".into(), file.into()]
            } else {
                vec![file.into()]
            };
            for (term, flag) in [("x-terminal-emulator", "-e"), ("gnome-terminal", "--"), ("konsole", "-e"), ("xterm", "-e")] {
                if let Some(t) = which(&[term]) {
                    detach(Command::new(t).current_dir(dir).arg(flag).args(&run).spawn()?);
                    return Ok(());
                }
            }
            detach(Command::new(&run[0]).args(&run[1..]).current_dir(dir).spawn()?);
            return Ok(());
        }
        open::that_detached(file)
    }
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

/// Größe des Papierkorbs für das Laufwerk des Pfads: Some(0) = Papierkorb aus,
/// Some(n) = höchstens n Bytes, None = unbekannt (oder nicht Windows).
pub fn recycle_bin_limit(path: &str) -> Option<u64> {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Storage::FileSystem::GetVolumeNameForVolumeMountPointW;
        let root = crate::paths::root_of(path)?;
        let wide: Vec<u16> = root.encode_utf16().chain(std::iter::once(0)).collect();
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
    trash::delete(path).map_err(|e| e.to_string())
}
