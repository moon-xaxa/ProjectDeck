//! Testserver: beantwortet die /api/-Anfragen über HTTP wie früher server.ps1, damit die
//! Referenztests (tests/api-test.mjs --rust) das Rust-Backend prüfen können. Liefert außerdem
//! die Oberfläche aus web/ aus. Nicht Teil des Programms.
//!
//!   api-server --port 8798 --data-dir <Ordner> [--default-scan-root <Ordner>] [--web-dir <Ordner>] [--dash-dir <Ordner>]

use projectdeck_core::{Api, Body, Config, NoDialogs, Request, MAX_BODY_BYTES, MAX_IMPORT_BYTES};
use serde_json::json;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tiny_http::{Header, Response, Server};

struct Args {
    port: u16,
    data_dir: PathBuf,
    default_scan_root: Option<String>,
    web_dir: Option<PathBuf>,
    dash_dir: Option<String>,
}

fn parse_args() -> Args {
    let mut a = Args { port: 8765, data_dir: PathBuf::from("data"), default_scan_root: None, web_dir: None, dash_dir: None };
    let mut it = std::env::args().skip(1);
    while let Some(k) = it.next() {
        let v = it.next().unwrap_or_default();
        match k.as_str() {
            "--port" => a.port = v.parse().expect("--port: Zahl erwartet"),
            "--data-dir" => a.data_dir = PathBuf::from(v),
            "--default-scan-root" => a.default_scan_root = Some(v),
            "--web-dir" => a.web_dir = Some(PathBuf::from(v)),
            "--dash-dir" => a.dash_dir = Some(v),
            _ => panic!("unbekannte Option: {k}"),
        }
    }
    a
}

fn header(k: &str, v: &str) -> Header {
    Header::from_bytes(k.as_bytes(), v.as_bytes()).expect("gültiger Header")
}

fn send(req: tiny_http::Request, status: u16, content_type: &str, bytes: Vec<u8>) {
    let res = Response::from_data(bytes)
        .with_status_code(status)
        .with_header(header("Content-Type", content_type))
        .with_header(header("Cache-Control", "no-store"))
        .with_header(header("X-Content-Type-Options", "nosniff"));
    let _ = req.respond(res);
}

fn send_json(req: tiny_http::Request, status: u16, body: &serde_json::Value) {
    send(req, status, "application/json; charset=utf-8", body.to_string().into_bytes());
}

fn send_error(req: tiny_http::Request, status: u16, code: &str, message: &str) {
    send_json(req, status, &json!({ "error": message, "code": code }));
}

fn get_header(req: &tiny_http::Request, name: &'static str) -> Option<String> {
    req.headers().iter().find(|h| h.field.equiv(name)).map(|h| h.value.as_str().to_string())
}

/// Statische Dateien aus web/ (wie Invoke-Static)
fn serve_static(req: tiny_http::Request, path: &str, web_dir: &Path, icon: &Path) {
    let text = |s: &str| s.as_bytes().to_vec();
    if path == "/favicon.ico" {
        match std::fs::read(icon) {
            Ok(b) => send(req, 200, "image/x-icon", b),
            Err(_) => send(req, 404, "text/plain; charset=utf-8", text("Nicht gefunden")),
        }
        return;
    }
    let rel = if path == "/" || path.is_empty() { "index.html" } else { path.trim_start_matches('/') };
    if rel.split(['/', '\\']).any(|c| c == "..") || rel.contains(':') || rel.starts_with('\\') {
        send(req, 403, "text/plain; charset=utf-8", text("Verboten"));
        return;
    }
    let full = web_dir.join(rel);
    let ext = full.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    let ctype = match ext.as_str() {
        "html" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" => "text/javascript; charset=utf-8",
        "ico" => "image/x-icon",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        _ => "",
    };
    match (ctype, std::fs::read(&full)) {
        ("", _) | (_, Err(_)) => send(req, 404, "text/plain; charset=utf-8", text("Nicht gefunden")),
        (ct, Ok(b)) => send(req, 200, ct, b),
    }
}

fn handle(api: &Api, mut req: tiny_http::Request, port: u16, web_dir: &Path, icon: &Path) {
    let url = req.url().to_string();
    let method = req.method().as_str().to_ascii_uppercase();
    let raw_path = url.split('?').next().unwrap_or("");
    let path = projectdeck_core::util::percent_decode(raw_path, false);

    if !path.starts_with("/api/") {
        if method == "GET" {
            serve_static(req, &path, web_dir, icon);
        } else {
            send_error(req, 405, "method_not_allowed", "Methode nicht erlaubt.");
        }
        return;
    }
    // Schutz vor Anfragen fremder Webseiten: nur eigene Herkunft, nur JSON
    if let Some(origin) = get_header(&req, "Origin") {
        if origin != format!("http://localhost:{port}") && origin != format!("http://127.0.0.1:{port}") {
            send_error(req, 403, "forbidden_origin", "Fremde Herkunft nicht erlaubt.");
            return;
        }
    }
    if method == "POST" || method == "PUT" {
        let ok = get_header(&req, "Content-Type")
            .map(|c| projectdeck_core::util::starts_with_ic(&c, "application/json"))
            .unwrap_or(false);
        if !ok {
            send_error(req, 415, "content_type", "Content-Type muss application/json sein.");
            return;
        }
    }
    // Höchstens 15 MB lesen (Import); die Endpunkte prüfen ihre eigene Grenze
    let limit = MAX_IMPORT_BYTES.max(MAX_BODY_BYTES) + 1;
    let mut bytes = Vec::new();
    let _ = req.as_reader().take(limit as u64).read_to_end(&mut bytes);
    let body = if bytes.is_empty() { Body::None } else { Body::Raw(bytes) };
    let res = api.handle(&Request::new(&method, &url, body));
    send_json(req, res.status, &res.body);
}

fn main() {
    let args = parse_args();
    let repo = Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("..");
    let web_dir = args.web_dir.clone().unwrap_or_else(|| repo.join("web"));
    let icon = repo.join("assets").join("icons").join("icon.ico");
    let api = Arc::new(Api::new(
        Config { data_dir: args.data_dir.clone(), default_scan_root: args.default_scan_root.clone(), dash_dir: args.dash_dir.clone() },
        Box::new(NoDialogs),
    ));
    api.log(&format!("Testserver gestartet auf http://localhost:{}/", args.port));

    // localhost kann IPv4 oder IPv6 sein: auf beiden lauschen
    let mut threads = Vec::new();
    for addr in [format!("127.0.0.1:{}", args.port), format!("[::1]:{}", args.port)] {
        let Ok(server) = Server::http(&addr) else {
            eprintln!("Konnte {addr} nicht öffnen");
            continue;
        };
        let (api, web_dir, icon, port) = (api.clone(), web_dir.clone(), icon.clone(), args.port);
        threads.push(std::thread::spawn(move || {
            for req in server.incoming_requests() {
                handle(&api, req, port, &web_dir, &icon);
            }
        }));
    }
    if threads.is_empty() {
        std::process::exit(1);
    }
    for t in threads {
        let _ = t.join();
    }
}
