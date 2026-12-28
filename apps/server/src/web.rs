//! The door: HTTP to open a table and sit down at it, the web app itself, and the way to a connection (socket.rs).

use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, UNIX_EPOCH};

use bytes::Bytes;
use futures_util::TryStreamExt;
use http_body_util::combinators::UnsyncBoxBody;
use http_body_util::{BodyExt, Full, LengthLimitError, Limited, StreamBody};
use hyper::body::{Frame, Incoming};
use hyper::header::{self, HeaderValue};
use hyper::service::service_fn;
use hyper::{Method, Request, Response, StatusCode};
use hyper_util::rt::{TokioIo, TokioTimer};
use serde_json::{Map, Value};
use tokio::net::TcpListener;
use tokio_util::io::ReaderStream;

use crate::limits::Limits;
use crate::room::{Ask, Seated};
use crate::rooms::Rooms;
use crate::socket;
use crate::trouble::{Res, Trouble, note, refuse};

/// The largest body a request may have: a deck with its printings.
const MAX_BODY: usize = 256 * 1024;
const NOTHING: &str = "There is nothing here.";

type Body = UnsyncBoxBody<Bytes, std::io::Error>;
type Answer = Response<Body>;

pub struct Web {
    rooms: Arc<Rooms>,
    root: Option<PathBuf>,
    began: Instant,
    opening: Limits,
    asking: Limits,
    connections: Mutex<HashMap<String, usize>>,
}

/// One connection of an address, counted for as long as it is there.
struct Counted {
    web: Arc<Web>,
    who: String,
}
impl Drop for Counted {
    fn drop(&mut self) {
        self.web.rooms.shared.stats.connections.fetch_sub(1, Ordering::Relaxed);
        let mut by = self.web.connections.lock().unwrap();
        if let Some(n) = by.get_mut(&self.who) {
            *n -= 1;
            if *n == 0 {
                by.remove(&self.who);
            }
        }
    }
}

fn full(bytes: impl Into<Bytes>) -> Body {
    Full::new(bytes.into()).map_err(|e| match e {}).boxed_unsync()
}
fn json(status: u16, body: String) -> Answer {
    Response::builder().status(status).header(header::CONTENT_TYPE, "application/json").header(header::CACHE_CONTROL, "no-store").body(full(body)).expect("an answer")
}

impl Web {
    pub fn new(rooms: Arc<Rooms>) -> std::io::Result<Arc<Web>> {
        let c = &rooms.config;
        let root = c.web_dir.as_ref().map(std::fs::canonicalize).transpose()?;
        let (opening, asking) = (Limits::new(c.rooms_per_hour, c.rooms_per_hour / 3600.0), Limits::new(12.0 * c.requests_per_second, c.requests_per_second));
        Ok(Arc::new(Web { root, began: Instant::now(), opening, asking, connections: Mutex::default(), rooms }))
    }

    pub async fn serve(self: Arc<Web>, listener: TcpListener) {
        loop {
            let (stream, from) = match listener.accept().await {
                Ok(x) => x,
                Err(e) => {
                    // (Out of files, most likely: those there are go on.)
                    note(format!("accepting: {e}"));
                    tokio::time::sleep(Duration::from_millis(100)).await;
                    continue;
                }
            };
            let _ = stream.set_nodelay(true);
            let web = self.clone();
            tokio::spawn(async move {
                let service = service_fn(move |req| {
                    let web = web.clone();
                    async move { Ok::<_, std::convert::Infallible>(web.answer(req, from).await) }
                });
                // (Whoever takes longer than this to say what they want isn't waited for.)
                let _ = hyper::server::conn::http1::Builder::new().timer(TokioTimer::new()).header_read_timeout(Duration::from_secs(10)).serve_connection(TokioIo::new(stream), service).with_upgrades().await;
            });
        }
    }

    fn address(&self, req: &Request<Incoming>, from: SocketAddr) -> String {
        let forwarded = self.rooms.config.trust_proxy.then(|| req.headers().get("x-forwarded-for")?.to_str().ok()?.rsplit(',').next().map(|s| s.trim().to_string())).flatten();
        forwarded.filter(|f| !f.is_empty()).unwrap_or_else(|| from.ip().to_canonical().to_string())
    }

    async fn answer(self: Arc<Self>, mut req: Request<Incoming>, from: SocketAddr) -> Answer {
        if req.headers().get(header::UPGRADE).is_some_and(|u| u.as_bytes().eq_ignore_ascii_case(b"websocket")) {
            return self.connect(&mut req, from);
        }
        let (method, path) = (req.method().clone(), req.uri().path().to_string());
        let r = if path == "/healthz" {
            let ready = self.rooms.ready.load(Ordering::Relaxed);
            Ok(json(if ready { 200 } else { 503 }, self.stats(ready).await))
        } else if path.starts_with("/api/") {
            self.api(req, from, &path).await
        } else {
            self.file(&req, &path).await
        };
        r.unwrap_or_else(|e| {
            if let Trouble::Broken(why) = &e {
                note(format!("{method} {path}: {why}"));
            }
            let (status, error) = e.said();
            json(status, serde_json::json!({ "error": error }).to_string())
        })
    }

    async fn stats(&self, ready: bool) -> String {
        let (s, r) = (&self.rooms.shared, &self.rooms);
        let games: u64 = s.pool.pids().into_iter().map(memory).sum();
        serde_json::json!({
            "ok": ready, "uptime": self.began.elapsed().as_secs(), "rooms": r.size(), "roomsInMemory": r.in_memory().await, "gamesOpen": s.pool.open(),
            "connections": s.stats.connections.load(Ordering::Relaxed), "processes": r.config.workers, "processesReplaced": s.pool.replaced.load(Ordering::Relaxed),
            "messages": s.stats.messages.load(Ordering::Relaxed), "refused": s.stats.refused.load(Ordering::Relaxed),
            "memoryMB": memory(std::process::id()) / 1_000_000, "gamesMemoryMB": games / 1_000_000, "cards": s.cards.count,
        })
        .to_string()
    }

    // -- tables -------------------------------------------------------------------------------------------------------

    async fn api(&self, req: Request<Incoming>, from: SocketAddr, path: &str) -> Res<Answer> {
        let who = self.address(&req, from);
        if !self.asking.take(&who) {
            return refuse(429, "Too many requests. Wait a moment.");
        }
        let parts: Vec<&str> = path.split('/').skip(2).collect();
        let (code, verb) = match parts[..] {
            ["rooms"] => (None, None),
            ["rooms", code] if !code.is_empty() => (Some(code), None),
            ["rooms", code, verb] if !code.is_empty() && !verb.is_empty() => (Some(code), Some(verb)),
            _ => return refuse(404, NOTHING),
        };
        let rooms = &self.rooms;
        if let (&Method::GET, Some(code), None) = (req.method(), code, verb) {
            let (_, h) = rooms.get(code).await?;
            return Ok(json(200, rooms.ask(&h, Ask::Info).await?));
        }
        if req.method() != Method::POST {
            return refuse(405, "That can’t be done here.");
        }
        let mut body = body_of(req).await?;
        let mut take = |k: &str| body.remove(k).unwrap_or(Value::Null);
        let seated = |status, code: String, s: Seated| Ok(json(status, format!(r#"{{"code":"{code}","seat":"{}","token":"{}","room":{}}}"#, s.seat, s.token, s.room)));
        let Some(code) = code else {
            // (The deck is looked at first: a table nobody can sit at isn't opened.)
            let deck = rooms.deck_of(Some(&take("deck")))?;
            if !self.opening.take(&who) {
                return refuse(429, "You have opened many tables. Try again later.");
            }
            let (code, h) = rooms.create(Some(&take("settings"))).await?;
            let name = take("name");
            return seated(201, code, rooms.ask(&h, |tell| Ask::Sit { name, deck, tell }).await??);
        };
        let (code, h) = rooms.get(code).await?;
        match verb {
            Some("join") => {
                let (deck, name) = (rooms.deck_of(Some(&take("deck")))?, take("name"));
                seated(200, code, rooms.ask(&h, |tell| Ask::Sit { name, deck, tell }).await??)
            }
            Some("leave") => rooms.ask(&h, |tell| Ask::Leave { token: take("token"), tell }).await?.map(|()| json(200, r#"{"ok":true}"#.into())),
            Some("start") => rooms.ask(&h, |tell| Ask::Start { token: take("token"), tell }).await?.map(|()| json(200, r#"{"ok":true}"#.into())),
            _ => refuse(404, NOTHING),
        }
    }

    // -- the web app --------------------------------------------------------------------------------------------------

    async fn file(&self, req: &Request<Incoming>, path: &str) -> Res<Answer> {
        let Some(root) = self.root.as_deref().filter(|_| matches!(*req.method(), Method::GET | Method::HEAD)) else { return refuse(404, NOTHING) };
        let Some(asked) = under(path) else { return refuse(404, NOTHING) };
        let mut target = root.join(asked);
        let mut meta = tokio::fs::metadata(&target).await.ok().filter(|m| m.is_file());
        // (The app has one page; /ABC234 is a table's address in it.)
        if meta.is_none() {
            target = root.join("index.html");
            meta = tokio::fs::metadata(&target).await.ok().filter(|m| m.is_file());
        }
        let Some(meta) = meta else { return refuse(404, NOTHING) };
        let changed = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis());
        let tag = format!("\"{:x}-{changed:x}\"", meta.len());
        let answer = Response::builder()
            .header(header::CONTENT_TYPE, kind_of(&target))
            .header(header::ETAG, &tag)
            .header(header::CACHE_CONTROL, if is_forever(path) { "public, max-age=31536000, immutable" } else { "no-cache" })
            .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff");
        if req.headers().get(header::IF_NONE_MATCH).is_some_and(|t| t.as_bytes() == tag.as_bytes()) {
            return Ok(answer.status(StatusCode::NOT_MODIFIED).body(full("")).expect("an answer"));
        }
        let answer = answer.header(header::CONTENT_LENGTH, meta.len());
        let body = if req.method() == Method::HEAD { full("") } else { StreamBody::new(ReaderStream::with_capacity(tokio::fs::File::open(&target).await?, 1 << 16).map_ok(Frame::data)).boxed_unsync() };
        Ok(answer.body(body).expect("an answer"))
    }

    // -- connections --------------------------------------------------------------------------------------------------

    fn connect(self: Arc<Self>, req: &mut Request<Incoming>, from: SocketAddr) -> Answer {
        let who = self.address(req, from);
        let ready = self.rooms.ready.load(Ordering::Relaxed);
        let turned_away = |status: StatusCode| Response::builder().status(status).header(header::CONNECTION, HeaderValue::from_static("close")).body(full("")).expect("an answer");
        if !ready {
            return turned_away(StatusCode::SERVICE_UNAVAILABLE);
        }
        let c = &self.rooms.config;
        let counted = {
            let mut by = self.connections.lock().unwrap();
            let all = &self.rooms.shared.stats.connections;
            if req.uri().path() != "/play" || all.load(Ordering::Relaxed) >= c.max_connections || by.get(&who).is_some_and(|&n| n >= c.connections_per_address) {
                return turned_away(StatusCode::TOO_MANY_REQUESTS);
            }
            *by.entry(who.clone()).or_insert(0) += 1;
            all.fetch_add(1, Ordering::Relaxed);
            Counted { web: self.clone(), who }
        };
        match yawc::WebSocket::upgrade_with_options(req, socket::options()) {
            Ok((answer, ws)) => {
                tokio::spawn(async move {
                    if let Ok(ws) = ws.await {
                        socket::greet(ws, counted.web.rooms.clone()).await;
                    }
                    drop(counted);
                });
                answer.map(|_| full(""))
            }
            Err(_) => turned_away(StatusCode::BAD_REQUEST),
        }
    }
}

async fn body_of(req: Request<Incoming>) -> Res<Map<String, Value>> {
    let read = tokio::time::timeout(Duration::from_secs(30), Limited::new(req.into_body(), MAX_BODY).collect()).await;
    let bytes = match read {
        Ok(Ok(b)) => b.to_bytes(),
        Ok(Err(e)) if e.is::<LengthLimitError>() => return refuse(413, "That is too much at once."),
        _ => return refuse(400, "The request broke off."),
    };
    if bytes.is_empty() {
        return Ok(Map::new());
    }
    match serde_json::from_slice(&bytes) {
        Ok(Value::Object(m)) => Ok(m),
        _ => refuse(400, "That isn’t JSON."),
    }
}

/// The path of a file below the web app's folder; None for anything that isn't below it.
fn under(path: &str) -> Option<PathBuf> {
    let mut bytes = vec![];
    let mut rest = path.as_bytes();
    while let [b, tail @ ..] = rest {
        if *b == b'%' {
            let hex = std::str::from_utf8(tail.get(..2)?).ok()?;
            bytes.push(u8::from_str_radix(hex, 16).ok()?);
            rest = &tail[2..];
        } else {
            bytes.push(*b);
            rest = tail;
        }
    }
    let text = String::from_utf8(bytes).ok()?;
    let relative = Path::new(text.trim_start_matches('/'));
    (!text.contains(['\0', '\\']) && relative.components().all(|c| matches!(c, Component::Normal(_) | Component::CurDir))).then(|| relative.to_path_buf())
}

/// Whether a file has its contents in its name (/assets/index-AbCd1234.js): it never changes.
fn is_forever(path: &str) -> bool {
    let Some(name) = path.rsplit_once("/assets/").map(|x| x.1).filter(|n| !n.contains('/')) else { return false };
    name.match_indices('-').any(|(i, _)| {
        let rest = &name.as_bytes()[i + 1..];
        rest.len() > 9 && rest[8] == b'.' && rest[..8].iter().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
    })
}

fn kind_of(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or_default() {
        "html" => "text/html; charset=utf-8",
        "js" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "gz" => "application/gzip",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" => "image/jpeg",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "woff2" => "font/woff2",
        "wasm" => "application/wasm",
        "ico" => "image/x-icon",
        _ => "application/octet-stream",
    }
}

/// Bytes of memory a process has, where the system says (Linux); 0 elsewhere.
fn memory(pid: u32) -> u64 {
    let status = std::fs::read_to_string(format!("/proc/{pid}/status")).unwrap_or_default();
    status.lines().find_map(|l| l.strip_prefix("VmRSS:")?.trim().strip_suffix(" kB")?.parse::<u64>().ok()).unwrap_or(0) * 1024
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_files_below_the_app() {
        assert_eq!(under("/assets/a.js"), Some("assets/a.js".into()));
        assert_eq!(under("/caf%C3%A9"), Some("café".into()));
        for bad in ["/../package.json", "/a/../../b", "/%2e%2e/x", "/a%00b", "/%zz", "/%2", "/..%5cx"] {
            assert_eq!(under(bad), None, "{bad}");
        }
        assert_eq!(under("//etc/passwd"), Some("etc/passwd".into()));
    }

    #[test]
    fn files_named_for_what_is_in_them() {
        for yes in ["/assets/index-CLhG3Z70.js", "/assets/cedh-2026-D8UVJelk.js", "/x/assets/a-_b-cdefg.css"] {
            assert!(is_forever(yes), "{yes}");
        }
        for no in ["/index.html", "/assets/logo.svg", "/assets/a-short.js", "/assets/x/a-12345678.js", "/a-12345678.js"] {
            assert!(!is_forever(no), "{no}");
        }
    }
}
