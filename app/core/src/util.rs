//! Kleine Hilfsfunktionen: JSON-Felder lesen wie im PowerShell-Server, Textprüfungen, Zeitstempel.

use jiff::{Timestamp, ZonedDateTime};
use serde_json::Value;
use std::time::SystemTime;

/// Test-Key: Das Objekt hat den Schlüssel (Groß-/Kleinschreibung zählt), auch wenn der Wert null ist.
pub fn has_key(v: &Value, key: &str) -> bool {
    matches!(v, Value::Object(m) if m.contains_key(key))
}

/// Get-Field: Wert des Schlüssels; None, wenn er fehlt, null ist oder `v` kein Objekt ist.
pub fn field<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    match v {
        Value::Object(m) => m.get(key).filter(|x| !x.is_null()),
        _ => None,
    }
}

/// Get-Field auf einem Wert, der selbst fehlen darf.
pub fn field_of<'a>(v: Option<&'a Value>, key: &str) -> Option<&'a Value> {
    v.and_then(|v| field(v, key))
}

/// Wert als Text, nur wenn er wirklich Text ist.
pub fn as_str(v: Option<&Value>) -> Option<&str> {
    v.and_then(Value::as_str)
}

/// `[string]$x` aus PowerShell: null wird "", Zahlen und Wahrheitswerte werden zu Text.
pub fn ps_str(v: Option<&Value>) -> String {
    match v {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Bool(b)) => if *b { "True".into() } else { "False".into() },
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::Array(a)) => a.iter().map(|x| ps_str(Some(x))).collect::<Vec<_>>().join(" "),
        Some(Value::Object(_)) => String::new(),
    }
}

/// Länge wie in .NET (UTF-16-Einheiten), damit die Grenzen genau wie früher gelten.
pub fn ulen(s: &str) -> usize {
    s.encode_utf16().count()
}

/// `-replace '[\r\n\t]+', ' '`
pub fn collapse_ws(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut in_run = false;
    for c in s.chars() {
        if matches!(c, '\r' | '\n' | '\t') {
            if !in_run {
                out.push(' ');
                in_run = true;
            }
        } else {
            out.push(c);
            in_run = false;
        }
    }
    out
}

/// Einzeilig machen und trimmen (Beschreibung, To-do-Text, Kategoriename).
pub fn one_line(s: &str) -> String {
    collapse_ws(s).trim().to_string()
}

/// Vergleich ohne Groß-/Kleinschreibung.
pub fn eq_ic(a: &str, b: &str) -> bool {
    a == b || a.to_lowercase() == b.to_lowercase()
}

pub fn starts_with_ic(s: &str, prefix: &str) -> bool {
    s.len() >= prefix.len() && s.is_char_boundary(prefix.len()) && s[..prefix.len()].eq_ignore_ascii_case(prefix)
}

/// Link-Adresse: `^(?i)(https?://\S+|file:[^\r\n\t]+)$`, höchstens 2048 Zeichen.
pub fn is_link_url(url: &str) -> bool {
    if url.trim().is_empty() || ulen(url) > 2048 {
        return false;
    }
    for p in ["http://", "https://"] {
        if starts_with_ic(url, p) {
            let rest = &url[p.len()..];
            return !rest.is_empty() && !rest.chars().any(char::is_whitespace);
        }
    }
    if starts_with_ic(url, "file:") {
        let rest = &url[5..];
        return !rest.is_empty() && !rest.chars().any(|c| matches!(c, '\r' | '\n' | '\t'));
    }
    false
}

/// Webadresse für Startziele: `^(?i)https?://[^\s/]+\S*$`, höchstens 2048 Zeichen.
pub fn is_web_url(url: &str) -> bool {
    if url.trim().is_empty() || ulen(url) > 2048 {
        return false;
    }
    for p in ["http://", "https://"] {
        if starts_with_ic(url, p) {
            let rest = &url[p.len()..];
            return match rest.chars().next() {
                Some(c) if c != '/' && !c.is_whitespace() => !rest.chars().any(char::is_whitespace),
                _ => false,
            };
        }
    }
    false
}

/// Deadline: null oder gültiges Datum JJJJ-MM-TT.
pub fn is_deadline(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => true,
        Some(Value::String(s)) => is_date(s),
        _ => false,
    }
}

pub fn is_date(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' {
        return false;
    }
    if !b.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit()) {
        return false;
    }
    let year: u32 = s[0..4].parse().unwrap_or(0);
    let month: u32 = s[5..7].parse().unwrap_or(0);
    let day: u32 = s[8..10].parse().unwrap_or(0);
    if year == 0 || !(1..=12).contains(&month) || day == 0 {
        return false;
    }
    let leap = (year.is_multiple_of(4) && !year.is_multiple_of(100)) || year.is_multiple_of(400);
    let max = match month {
        2 if leap => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    };
    day <= max
}

/// Zeit als UTC im Format 2026-01-15T10:00:00Z (sekundengenau).
pub fn iso_utc(t: SystemTime) -> String {
    // Außerhalb der Jahre -9999 bis 9999 (kaputte Dateizeit): 1970 statt Absturz
    let t = Timestamp::try_from(t).unwrap_or(Timestamp::UNIX_EPOCH);
    t.strftime("%Y-%m-%dT%H:%M:%SZ").to_string()
}

pub fn now_iso() -> String {
    iso_utc(SystemTime::now())
}

/// Jetzige Ortszeit, Format wie bei strftime
pub fn local_time(format: &str) -> String {
    ZonedDateTime::now().strftime(format).to_string()
}

/// Ortszeit für Dateinamen: 20261220-143000 bzw. mit Millisekunden 20261220-143000-123.
pub fn local_stamp(millis: bool) -> String {
    local_time(if millis { "%Y%m%d-%H%M%S-%3f" } else { "%Y%m%d-%H%M%S" })
}

/// Heutiger Tag (Ortszeit) für Dateinamen: 20261222
pub fn local_day() -> String {
    local_time("%Y%m%d")
}

/// Prozent-Kodierung auflösen (UTF-8). Ungültige Folgen bleiben stehen; `plus` wandelt + in Leerzeichen.
pub fn percent_decode(s: &str, plus: bool) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        if c == b'%' && i + 2 < b.len() {
            let hex = |x: u8| (x as char).to_digit(16);
            if let (Some(h), Some(l)) = (hex(b[i + 1]), hex(b[i + 2])) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(if plus && c == b'+' { b' ' } else { c });
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates() {
        assert!(is_date("2026-12-31"));
        assert!(is_date("2024-02-29"));
        assert!(!is_date("2026-02-30"));
        assert!(!is_date("31.12.2026"));
        assert!(!is_date("0000-01-01"));
    }

    #[test]
    fn times() {
        let at = |ms| SystemTime::UNIX_EPOCH + std::time::Duration::from_millis(ms);
        assert_eq!(iso_utc(at(0)), "1970-01-01T00:00:00Z");
        assert_eq!(iso_utc(at(1_768_471_200_999)), "2026-01-15T10:00:00Z");
        // Muster statt Werten: Ortszeit hängt vom Rechner ab
        let shape = |s: String| s.chars().map(|c| if c.is_ascii_digit() { '0' } else { c }).collect::<String>();
        assert_eq!(shape(local_stamp(false)), "00000000-000000");
        assert_eq!(shape(local_stamp(true)), "00000000-000000-000");
        assert_eq!(shape(local_day()), "00000000");
        assert_eq!(shape(local_time("%Y-%m-%d %H:%M:%S")), "0000-00-00 00:00:00");
    }

    /// Ohne Zeitzonendaten rechnet jiff still mit UTC weiter; dann stünden im Protokoll falsche Zeiten.
    #[test]
    fn system_time_zone_is_known() {
        assert!(jiff::tz::TimeZone::try_system().is_ok());
    }

    #[test]
    fn urls() {
        assert!(is_link_url("https://example.com/doku"));
        assert!(is_link_url("file:///C:/x"));
        assert!(!is_link_url("javascript:alert(1)"));
        assert!(!is_link_url("https://a b"));
        assert!(is_web_url("http://localhost:3000"));
        assert!(!is_web_url("ftp://x"));
        assert!(!is_web_url("http:///x"));
    }

    #[test]
    fn whitespace() {
        assert_eq!(one_line("  Beschreibung\tmit Tab  "), "Beschreibung mit Tab");
        assert_eq!(collapse_ws("a\r\n\tb"), "a b");
    }

    #[test]
    fn decode() {
        assert_eq!(percent_decode("C%3A%5CProjekte%5C%C3%84", false), "C:\\Projekte\\Ä");
        assert_eq!(percent_decode("a+b%2", true), "a b%2");
    }
}
