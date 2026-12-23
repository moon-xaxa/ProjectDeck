//! Einfaches Protokoll (server.log im Datenordner), wird bei 1 MB nach server.log.1 verschoben.

use crate::util;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::Mutex;

const MAX_LOG_BYTES: u64 = 1024 * 1024;

pub struct Logger {
    file: PathBuf,
    lock: Mutex<()>,
}

impl Logger {
    pub fn new(file: PathBuf) -> Self {
        Logger { file, lock: Mutex::new(()) }
    }

    pub fn write(&self, message: &str) {
        let _guard = self.lock.lock().unwrap_or_else(|p| p.into_inner());
        if fs::metadata(&self.file).map(|m| m.len() > MAX_LOG_BYTES).unwrap_or(false) {
            let mut old = self.file.clone().into_os_string();
            old.push(".1");
            let _ = fs::remove_file(&old);
            let _ = fs::rename(&self.file, &old);
        }
        let line = format!("{}  {}\n", util::local_time("%Y-%m-%d %H:%M:%S"), message);
        if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&self.file) {
            let _ = f.write_all(line.as_bytes());
        }
    }
}
