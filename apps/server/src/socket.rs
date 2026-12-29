//! A connection: someone who says which table they are at, and from then on plays or watches there.

use std::sync::Arc;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::time::Duration;

use bytes::Bytes;
use futures_util::{SinkExt, StreamExt};
use tokio::sync::{Notify, mpsc, oneshot};
use tokio::time::{Instant, interval_at, sleep, timeout};
use yawc::close::CloseCode;
use yawc::frame::{Frame, OpCode};
use yawc::{CompressionLevel, Options};

use crate::limits::Bucket;
use crate::room::{Ask, Handle, Message};
use crate::rooms::Rooms;
use crate::store::Raw;
use crate::trouble::{Refusal, Res, Trouble, note};

/// The largest message there may be.
const MAX_MESSAGE: usize = 64 * 1024;
/// A connection this far behind is closed: it comes back and gets the game as it is.
const MAX_BEHIND: usize = 16 * 1024 * 1024;
const HEARTBEAT: Duration = Duration::from_secs(25);
/// Someone who connects and says nothing isn't kept.
const SILENCE: Duration = Duration::from_secs(15);

enum Out {
    Text(Bytes),
    Close(u16, String),
}

/// A connection, as a room needs it.
#[derive(Clone)]
pub struct Client {
    pub id: u64,
    out: mpsc::UnboundedSender<Out>,
    behind: Arc<AtomicUsize>,
    kill: Arc<Notify>,
}
impl Client {
    pub fn send(&self, json: Bytes) {
        if self.behind.fetch_add(json.len(), Ordering::Relaxed) > MAX_BEHIND {
            self.kill.notify_one();
        }
        let _ = self.out.send(Out::Text(json));
    }
    pub fn close(&self, code: u16, reason: &str) {
        let _ = self.out.send(Out::Close(code, reason.into()));
    }
    /// Says why something wasn't done.
    pub fn refuse(&self, id: &Option<Raw>, why: &Trouble) {
        let (status, error) = why.said();
        // (The id goes back as it came: a number read and written again may not be the same one.)
        let id = id.as_ref().map_or("null", |i| i.get());
        self.send(format!(r#"{{"t":"error","id":{id},"status":{status},"error":{}}}"#, serde_json::to_string(error).expect("a text as JSON")).into());
    }
}

pub fn options() -> Options {
    Options::default().with_limits(MAX_MESSAGE + 1, MAX_MESSAGE + 1).with_compression_level(CompressionLevel::new(4)).with_compression_threshold(1024).with_utf8().with_no_delay()
}

pub async fn greet<S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin>(mut ws: yawc::WebSocket<S>, rooms: Arc<Rooms>) {
    static IDS: AtomicU64 = AtomicU64::new(1);
    let (out, mut outgoing) = mpsc::unbounded_channel();
    let client = Client { id: IDS.fetch_add(1, Ordering::Relaxed), out, behind: Arc::default(), kill: Arc::default() };
    let mut room: Option<Handle> = None;
    let mut entering: Option<oneshot::Receiver<Res<Handle>>> = None;
    // What they say between being welcomed by the room and this end of it hearing that they were.
    let mut early: Vec<Message> = vec![];
    let mut rate = Bucket::new(60.0, 20.0);
    let mut beat = interval_at(Instant::now() + HEARTBEAT, HEARTBEAT);
    let mut alive = true;
    let silent = sleep(SILENCE);
    let stats = &rooms.shared.stats;
    let work = async {
        tokio::pin!(silent);
        loop {
            tokio::select! {
                frame = ws.next() => {
                    let Some(frame) = frame else { return };
                    match frame.opcode() {
                        OpCode::Pong => alive = true,
                        OpCode::Close => return,
                        OpCode::Binary => client.close(1003, "Text only."),
                        OpCode::Text => {
                            stats.messages.fetch_add(1, Ordering::Relaxed);
                            if !rate.take() {
                                client.close(1008, "Too many messages at once.");
                                continue;
                            }
                            let Ok(m) = serde_json::from_slice::<Message>(frame.payload()) else {
                                client.send(Bytes::from_static("{\"t\":\"error\",\"error\":\"That isn’t JSON.\"}".as_bytes()));
                                continue;
                            };
                            if m.t == "ping" {
                                client.send(Bytes::from_static(b"{\"t\":\"pong\"}"));
                            } else if let Some(r) = &room {
                                if r.ask.send(Ask::Hear { client: client.id, message: Box::new(m) }).is_err() {
                                    // The room broke, or rests: whoever comes back finds it again.
                                    client.close(1012, "The table was opened again.");
                                }
                            } else if m.t == "enter" && entering.is_none() {
                                let (tell, told) = oneshot::channel();
                                entering = Some(told);
                                tokio::spawn(enter(rooms.clone(), client.clone(), m, tell));
                            } else if entering.is_some() {
                                early.push(m);
                            } else {
                                stats.refused.fetch_add(1, Ordering::Relaxed);
                                client.refuse(&m.id, &Trouble::Refusal(Refusal { status: 400, message: "Say which table first.".into() }));
                            }
                        }
                        _ => {}
                    }
                }
                Some(m) = outgoing.recv() => {
                    let mut next = Some(m);
                    while let Some(m) = next {
                        match m {
                            Out::Text(json) => {
                                let size = json.len();
                                if ws.feed(Frame::text(json)).await.is_err() {
                                    return;
                                }
                                client.behind.fetch_sub(size, Ordering::Relaxed);
                            }
                            Out::Close(code, reason) => {
                                // Said, and a moment for them to say so too.
                                if ws.send(Frame::close(CloseCode::from(code), reason)).await.is_ok() {
                                    let _ = timeout(Duration::from_secs(2), async { while ws.next().await.is_some_and(|f| f.opcode() != OpCode::Close) {} }).await;
                                }
                                return;
                            }
                        }
                        next = outgoing.try_recv().ok();
                    }
                    if ws.flush().await.is_err() {
                        return;
                    }
                }
                r = async { entering.as_mut().expect("someone entering").await }, if entering.is_some() => {
                    entering = None;
                    match r {
                        Ok(Ok(handle)) => {
                            for message in early.drain(..) {
                                let _ = handle.ask.send(Ask::Hear { client: client.id, message: Box::new(message) });
                            }
                            room = Some(handle);
                        }
                        Ok(Err(why)) => {
                            if let Trouble::Broken(e) = &why {
                                note(format!("entering: {e}"));
                            }
                            stats.refused.fetch_add(1, Ordering::Relaxed);
                            early.clear();
                            client.refuse(&None, &why);
                        }
                        Err(_) => return,
                    }
                }
                _ = beat.tick() => {
                    // No answer to the last one: they're gone, whatever the network says.
                    if !alive || ws.send(Frame::ping(Bytes::new())).await.is_err() {
                        return;
                    }
                    alive = false;
                }
                () = &mut silent, if !silent.is_elapsed() => {
                    if room.is_none() && entering.is_none() {
                        client.close(4001, "Nobody said who they are.");
                    }
                }
            }
        }
    };
    tokio::select! {
        () = work => {}
        () = client.kill.notified() => {}
    }
    // (Someone who leaves while they are entering: `enter` finds nobody to tell, and takes them out again.)
    if let Some(r) = room {
        let _ = r.ask.send(Ask::Exit { client: client.id });
    }
}

/// Finds the table someone asked for and takes them in.
async fn enter(rooms: Arc<Rooms>, client: Client, m: Message, tell: oneshot::Sender<Res<Handle>>) {
    let id = client.id;
    let r = async {
        let (_, handle) = rooms.get(m.room.as_ref().and_then(|r| r.as_str()).unwrap_or_default()).await?;
        rooms.ask(&handle, |tell| Ask::Enter { client, token: m.token, tell }).await??;
        Ok(handle)
    }
    .await;
    if let Err(Ok(handle)) = tell.send(r) {
        let _ = handle.ask.send(Ask::Exit { client: id });
    }
}
