//! The processes games run in, and which game is in which. The rules engine is the web app's, in TypeScript (games/): it works
//! there and nowhere else. A process that takes too long over an answer, or dies, is replaced, and the games it held are no
//! longer open: the room opens them again (room.rs).
//!
//! What goes to and fro is JSON behind its length. Of an answer only what the server itself needs is read; views, patches
//! and actions are passed on as they came.

use std::collections::{HashMap, HashSet};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tokio::io::{AsyncReadExt, AsyncWriteExt, BufReader, BufWriter};
use tokio::process::{Child, Command};
use tokio::sync::{Notify, mpsc, oneshot};

use crate::store::Raw;
use crate::trouble::note;

pub const LOST: &str = "The game’s process was lost.";
/// No answer is this long: something else is being said.
const MOST: u32 = 1 << 30;

/// How a game stands.
#[derive(Clone, Serialize, Deserialize)]
pub struct Standing {
    /// Actions taken so far.
    pub n: u64,
    pub decider: Option<String>,
    pub over: bool,
    pub result: Option<Raw>,
    pub turn: i64,
    /// A loop that could be gone round again, or that somebody proposes to.
    #[serde(default, rename = "loop", skip_serializing_if = "Option::is_none")]
    pub round: Option<Raw>,
}

#[derive(Default, Deserialize)]
pub struct Reply {
    pub ok: bool,
    pub error: Option<String>,
    #[serde(default)]
    pub crash: bool,
    pub standing: Option<Standing>,
    #[serde(default)]
    pub actions: Vec<Raw>,
    /// What each seat is told of it, by seat ('' for those who only watch).
    #[serde(default)]
    pub updates: HashMap<String, Raw>,
    pub view: Option<Raw>,
    pub state: Option<Raw>,
}
impl Reply {
    fn lost() -> Reply {
        Reply { error: Some(LOST.into()), crash: true, ..Reply::default() }
    }
    pub fn is_lost(&self) -> bool {
        self.error.as_deref() == Some(LOST)
    }
    pub fn error(&self) -> &str {
        self.error.as_deref().unwrap_or("no reason given")
    }
}

#[derive(Clone, Copy, PartialEq)]
pub enum Op {
    Open,
    Close,
    Other,
}

struct Process {
    /// Which of those that have been in this place it is.
    life: u64,
    say: mpsc::UnboundedSender<Vec<u8>>,
    kill: Arc<Notify>,
    games: HashSet<String>,
    waiting: HashMap<u64, oneshot::Sender<Reply>>,
    pid: Option<u32>,
}

#[derive(Default)]
struct State {
    processes: Vec<Process>,
    place: HashMap<String, usize>,
    closed: bool,
}

pub struct Pool {
    me: Weak<Pool>,
    program: std::path::PathBuf,
    node: String,
    time: Duration,
    state: Mutex<State>,
    n: AtomicU64,
    /// Processes replaced so far.
    pub replaced: AtomicU64,
}

impl Pool {
    /// Starts them. (Whether they run at all is looked at first: a server without a rules engine is no use.)
    pub async fn start(node: &str, program: &std::path::Path, size: usize, time: Duration) -> Result<Arc<Pool>, String> {
        if !program.exists() {
            return Err(format!("{} isn’t there: build it with `pnpm --filter @mtg/server build`, or say where it is with GAMES.", program.display()));
        }
        Command::new(node).arg("--version").stdout(Stdio::null()).status().await.map_err(|e| format!("“{node}” doesn’t run ({e}): the games need Node 22 or later (NODE says where it is)."))?;
        let pool = Arc::new_cyclic(|me| Pool { me: me.clone(), program: program.into(), node: node.into(), time, state: Mutex::default(), n: AtomicU64::new(1), replaced: AtomicU64::new(0) });
        {
            // (Held until all of them are in their places: each looks for its own as it starts.)
            let mut s = pool.state.lock().unwrap();
            s.processes = (0..size).map(|i| pool.launch(i, Duration::ZERO)).collect();
        }
        Ok(pool)
    }

    /// A new process for this place, after a wait. What is said to it before it is there it hears when it is.
    fn launch(&self, place: usize, wait: Duration) -> Process {
        let life = self.n.fetch_add(1, Ordering::Relaxed);
        let (say, hear) = mpsc::unbounded_channel();
        let kill = Arc::new(Notify::new());
        let (pool, stop) = (self.me.clone(), kill.clone());
        tokio::spawn(async move {
            tokio::time::sleep(wait).await;
            let began = Instant::now();
            let Some(p) = pool.upgrade() else { return };
            let why = match p.child() {
                Err(e) => format!("it didn’t start: {e}"),
                Ok(child) => {
                    p.about(place, life, |x| x.pid = child.id());
                    drop(p);
                    live(child, hear, stop, &pool, place, life).await
                }
            };
            if let Some(p) = pool.upgrade() {
                // One that can't even start isn't started over and over as fast as it dies.
                let wait = if began.elapsed() < Duration::from_secs(2) { Duration::from_secs(1) } else { Duration::ZERO };
                p.lose(place, life, &why, wait);
            }
        });
        Process { life, say, kill, games: HashSet::new(), waiting: HashMap::new(), pid: None }
    }

    fn child(&self) -> std::io::Result<Child> {
        Command::new(&self.node).arg("--max-old-space-size=2048").arg(&self.program).stdin(Stdio::piped()).stdout(Stdio::piped()).kill_on_drop(true).spawn()
    }

    /// Does something with the process in this place, if it is still the one meant.
    fn about<T>(&self, place: usize, life: u64, run: impl FnOnce(&mut Process) -> T) -> Option<T> {
        let mut s = self.state.lock().unwrap();
        s.processes.get_mut(place).filter(|p| p.life == life).map(run)
    }

    /// A process is given up: another takes its place, and everyone waiting for it is told.
    fn lose(&self, place: usize, life: u64, why: &str, wait: Duration) {
        let gone = {
            let mut s = self.state.lock().unwrap();
            if s.closed || s.processes.get(place).is_none_or(|p| p.life != life) {
                return;
            }
            let next = self.launch(place, wait);
            let gone = std::mem::replace(&mut s.processes[place], next);
            for g in &gone.games {
                s.place.remove(g);
            }
            gone
        };
        gone.kill.notify_one();
        self.replaced.fetch_add(1, Ordering::Relaxed);
        note(format!("a process with {} games was replaced: {why}", gone.games.len()));
        for w in gone.waiting.into_values() {
            let _ = w.send(Reply::lost());
        }
    }

    pub fn is_open(&self, game: &str) -> bool {
        self.state.lock().unwrap().place.contains_key(game)
    }
    pub fn open(&self) -> usize {
        self.state.lock().unwrap().place.len()
    }
    pub fn pids(&self) -> Vec<u32> {
        self.state.lock().unwrap().processes.iter().filter_map(|p| p.pid).collect()
    }

    /// Asks a game's process something; `request` is JSON.
    pub async fn ask(&self, game: &str, op: Op, request: &str) -> Reply {
        let n = self.n.fetch_add(1, Ordering::Relaxed);
        let body = format!(r#"{{"n":{n},"id":"{game}","request":{request}}}"#);
        let mut message = Vec::with_capacity(body.len() + 4);
        message.extend_from_slice(&(body.len() as u32).to_le_bytes());
        message.extend_from_slice(body.as_bytes());
        let (tell, told) = oneshot::channel();
        let (place, life) = {
            let mut s = self.state.lock().unwrap();
            let place = match s.place.get(game) {
                Some(&p) => p,
                None if op != Op::Open => return Reply::lost(),
                None => {
                    let p = (0..s.processes.len()).min_by_key(|&i| s.processes[i].games.len()).expect("a process");
                    s.processes[p].games.insert(game.to_string());
                    s.place.insert(game.to_string(), p);
                    p
                }
            };
            if op == Op::Close {
                s.place.remove(game);
                s.processes[place].games.remove(game);
            }
            let p = &mut s.processes[place];
            p.waiting.insert(n, tell);
            let _ = p.say.send(message);
            (place, p.life)
        };
        // (Playing a long game back takes longer than one action does.)
        let time = if op == Op::Open { self.time * 8 } else { self.time };
        match tokio::time::timeout(time, told).await {
            Ok(r) => r.unwrap_or_else(|_| Reply::lost()),
            Err(_) => {
                self.lose(place, life, &format!("something in game {game} took more than {} ms", time.as_millis()), Duration::ZERO);
                Reply::lost()
            }
        }
    }

    pub fn close(&self) {
        let mut s = self.state.lock().unwrap();
        s.closed = true;
        for p in &s.processes {
            p.kill.notify_one();
        }
    }
}

/// A process from its start to its end, and why it ended.
async fn live(mut child: Child, mut hear: mpsc::UnboundedReceiver<Vec<u8>>, stop: Arc<Notify>, pool: &Weak<Pool>, place: usize, life: u64) -> String {
    #[derive(Deserialize)]
    struct Envelope {
        n: u64,
        reply: Reply,
    }
    let mut into = BufWriter::new(child.stdin.take().expect("its input"));
    let mut from = BufReader::with_capacity(1 << 16, child.stdout.take().expect("its output"));
    let write = async {
        while let Some(m) = hear.recv().await {
            if into.write_all(&m).await.is_err() || (hear.is_empty() && into.flush().await.is_err()) {
                break;
            }
        }
        // (It has gone, or this place is another's: reading finds out which.)
        std::future::pending::<()>().await
    };
    let read = async {
        let mut body = vec![];
        loop {
            let len = match from.read_u32_le().await {
                Ok(n) if n <= MOST => n as usize,
                Ok(n) => return format!("it said something {n} bytes long"),
                Err(_) => return "it ended".to_string(),
            };
            body.resize(len, 0);
            if from.read_exact(&mut body).await.is_err() {
                return "it ended in the middle of an answer".to_string();
            }
            let Envelope { n, reply } = match serde_json::from_slice(&body) {
                Ok(e) => e,
                Err(e) => return format!("it said something that isn’t an answer: {e}"),
            };
            if body.capacity() > 1 << 22 {
                body = vec![];
            }
            let Some(p) = pool.upgrade() else { return "the server is closing".to_string() };
            if let Some(Some(tell)) = p.about(place, life, |x| x.waiting.remove(&n)) {
                let _ = tell.send(reply);
            }
        }
    };
    let why = tokio::select! {
        why = read => why,
        () = write => unreachable!(),
        () = stop.notified() => "it was given up on".to_string(),
    };
    let _ = child.start_kill();
    match child.wait().await {
        Ok(status) => format!("{why} ({status})"),
        Err(_) => why,
    }
}
