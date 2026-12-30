//! Every room there is: opening one, finding one, and letting go of those nobody is in.

use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::time::{Duration, SystemTime};

use serde_json::Value;
use serde_json::value::to_raw_value;
use tokio::sync::{Mutex, oneshot};

use crate::cards::Cards;
use crate::config::Config;
use crate::pool::Pool;
use crate::room::{self, Ask, Handle};
use crate::store::{Entry, Raw, Record, Settings, Store, is_code, new_code, now_ms};
use crate::trouble::{Res, Trouble, note, refuse};

#[derive(Default)]
pub struct Stats {
    pub messages: AtomicU64,
    pub refused: AtomicU64,
    pub connections: AtomicUsize,
}

/// What rooms have in common.
pub struct Shared {
    pub cards: Cards,
    pub store: Store,
    pub pool: Arc<Pool>,
    pub stats: Stats,
    /// How long a player has to have been away before the others may play on without them.
    pub away: Duration,
}

/// A deck as someone sent it, with every name known.
pub struct Deck {
    pub name: Value,
    pub commanders: Vec<String>,
    /// The deck's companion, which isn't one of its cards (CR 702.139a).
    pub companion: Option<String>,
    /// Every card of the deck by name, commanders included.
    pub cards: Vec<String>,
    pub skins: Option<Raw>,
}

pub struct Rooms {
    pub shared: Arc<Shared>,
    pub config: Config,
    pub ready: AtomicBool,
    live: Mutex<HashMap<String, Handle>>,
    count: AtomicUsize,
}

impl Rooms {
    pub fn new(shared: Arc<Shared>, config: Config) -> std::io::Result<Rooms> {
        let count = shared.store.codes()?.len().into();
        Ok(Rooms { shared, config, ready: AtomicBool::new(true), live: Mutex::default(), count })
    }

    pub fn size(&self) -> usize {
        self.count.load(Ordering::Relaxed)
    }
    pub async fn in_memory(&self) -> usize {
        self.live.lock().await.len()
    }

    /// Opens a table: its code, and how to reach it.
    pub async fn create(&self, settings: Option<&Value>) -> Res<(String, Handle)> {
        if self.size() >= self.config.max_rooms {
            return refuse(503, "The server is full. Try again later.");
        }
        let get = |k: &str| settings.and_then(|s| s.get(k));
        let clock = get("clock").and_then(|c| c.as_f64().or_else(|| c.as_str()?.trim().parse().ok())).filter(|c| c.is_finite() && *c > 0.0);
        let settings = Settings { clock: clock.map_or(0, |c| c.round().clamp(5.0, 3600.0) as u32), manual: get("manual") != Some(&Value::Bool(false)), watch: get("watch") == Some(&Value::Bool(true)) };
        let mut live = self.live.lock().await;
        let code = std::iter::repeat_with(new_code).find(|c| !live.contains_key(c) && !self.shared.store.exists(c)).expect("a code");
        self.shared.store.add(&code, &[Entry::Room { v: 1, code: &code, at: now_ms(), settings }])?;
        let record = Record { code: code.clone(), settings, seats: vec![], setup: None, log: vec![], stops: Default::default(), absent: vec![], result: None };
        let handle = room::run(record, self.shared.clone());
        live.insert(code.clone(), handle.clone());
        self.count.fetch_add(1, Ordering::Relaxed);
        Ok((code, handle))
    }

    /// A room by its code: from memory, or from its file.
    pub async fn get(&self, code: &str) -> Res<(String, Handle)> {
        const NONE: &str = "There is no table with that code.";
        let code = code.trim().to_uppercase();
        if !is_code(&code) {
            return refuse(404, NONE);
        }
        if let Some(h) = self.live.lock().await.get(&code).filter(|h| !h.ask.is_closed()) {
            return Ok((code, h.clone()));
        }
        let (shared, c) = (self.shared.clone(), code.clone());
        let Some(record) = tokio::task::spawn_blocking(move || shared.store.read(&c)).await?? else { return refuse(404, NONE) };
        // (Somebody else may have asked for it meanwhile.)
        let mut live = self.live.lock().await;
        let handle = match live.get(&code).filter(|h| !h.ask.is_closed()) {
            Some(h) => h.clone(),
            None => {
                let h = room::run(record, self.shared.clone());
                live.insert(code.clone(), h.clone());
                h
            }
        };
        Ok((code, handle))
    }

    /// Asks a room something and waits for what it says.
    pub async fn ask<T>(&self, handle: &Handle, make: impl FnOnce(oneshot::Sender<T>) -> Ask) -> Res<T> {
        let (tell, told) = oneshot::channel();
        let _ = handle.ask.send(make(tell));
        told.await.map_err(|_| Trouble::Broken("a room went away in the middle of a question".into()))
    }

    pub fn deck_of(&self, x: Option<&Value>) -> Res<Deck> {
        let get = |k: &str| x.and_then(|d| d.get(k));
        let names = |k: &str, most: usize| -> Vec<&str> {
            let list = get(k).and_then(Value::as_array).filter(|l| l.len() <= most).map(Vec::as_slice).unwrap_or_default();
            list.iter().map(|n| n.as_str().filter(|n| n.chars().count() < 200)).collect::<Option<_>>().unwrap_or_default()
        };
        let cards = names("cards", 250);
        if cards.len() < 40 {
            return refuse(400, "A deck has from 40 to 250 cards.");
        }
        let mut unknown: Vec<&str> = vec![];
        let mut all = Vec::with_capacity(cards.len());
        for n in cards {
            match self.shared.cards.name(n) {
                Some(name) => all.push(name.to_string()),
                None if unknown.contains(&n) => {}
                None => unknown.push(n),
            }
        }
        if !unknown.is_empty() {
            let more = if unknown.len() > 5 { format!(" and {} more", unknown.len() - 5) } else { String::new() };
            return refuse(400, format!("The server doesn’t know {}{more}.", unknown[..unknown.len().min(5)].join(", ")));
        }
        let commanders: Vec<String> = names("commanders", 2).into_iter().map(|n| self.shared.cards.name(n).unwrap_or(n).to_string()).collect();
        if commanders.iter().any(|c| !all.contains(c)) {
            return refuse(400, "The commander has to be one of the deck’s cards.");
        }
        let companion = match get("companion").and_then(Value::as_str).filter(|n| n.chars().count() < 200) {
            Some(n) => match self.shared.cards.name(n) {
                Some(name) => Some(name.to_string()),
                None => return refuse(400, format!("The server doesn’t know {n}.")),
            },
            None => None,
        };
        let skins = get("skins").filter(|s| s.is_object()).map(to_raw_value).transpose()?.filter(|s| s.get().len() < 60_000);
        Ok(Deck { name: get("name").filter(|n| n.is_string()).cloned().unwrap_or_else(|| "A deck".into()), commanders, companion, cards: all, skins })
    }

    /// Rooms nobody is in leave memory after a while, and the disk after a longer one.
    pub async fn tidy(&self, idle: Duration) -> std::io::Result<()> {
        let mut live = self.live.lock().await;
        let before = now_ms().saturating_sub(idle.as_millis() as u64);
        let resting: Vec<String> = live.iter().filter(|(_, h)| h.ask.is_closed() || (h.busy.load(Ordering::Relaxed) == 0 && h.touched.load(Ordering::Relaxed) <= before)).map(|(c, _)| c.clone()).collect();
        for code in resting {
            // (Its file is let go of before anybody can open it again: nobody finds a room while this has the list.)
            let handle = live.remove(&code).expect("a room of the list");
            let (done, at) = oneshot::channel();
            if handle.ask.send(Ask::Rest(done)).is_ok() {
                let _ = at.await;
            }
        }
        for code in self.shared.store.codes()? {
            if live.contains_key(&code) {
                continue;
            }
            let old = self.shared.store.touched_at(&code).and_then(|t| SystemTime::now().duration_since(t).ok()).is_some_and(|d| d > self.config.keep);
            if old {
                self.shared.store.remove(&code)?;
                self.count.fetch_sub(1, Ordering::Relaxed);
            }
        }
        Ok(())
    }

    /// Everyone is told that the server is stopping.
    pub async fn stop(&self) {
        self.ready.store(false, Ordering::Relaxed);
        for h in self.live.lock().await.values() {
            let _ = h.ask.send(Ask::Stop);
        }
    }

    /// Looks after things for as long as the server runs: what is written reaches the disk, and what is old goes.
    pub fn look_after(self: &Arc<Self>) {
        let shared = self.shared.clone();
        std::thread::spawn(move || {
            loop {
                std::thread::sleep(Duration::from_secs(1));
                if let Err(e) = shared.store.sync() {
                    note(format!("writing to the disk: {e}"));
                }
            }
        });
        let rooms = Arc::downgrade(self);
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_secs(60)).await;
                let Some(rooms) = rooms.upgrade() else { return };
                if let Err(e) = rooms.tidy(Duration::from_secs(600)).await {
                    note(format!("tidying: {e}"));
                }
            }
        });
    }
}
