//! A room: who is in it, and what each of them is told. It is a task of its own that does one thing at a time, in the order
//! things reached it. What a game does is written down before anyone hears of it (store.rs).

use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::time::Duration;

use bytes::Bytes;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use serde_json::value::RawValue;
use subtle::ConstantTimeEq;
use tokio::sync::{mpsc, oneshot};
use tokio::time::Instant;
use unicode_general_category::{GeneralCategory as Category, get_general_category};

use crate::pool::{Op, Reply, Standing};
use crate::rooms::{Deck, Shared};
use crate::socket::Client;
use crate::store::{Entry, Raw, Record, Seat, Settings, key_of, new_token, now_ms, random_hex, raw};
use crate::trouble::{Res, Trouble, note, refuse};

const SEATS: [&str; 4] = ["p1", "p2", "p3", "p4"];
/// Those who aren't playing: they all see the same.
const SPECTATORS: &str = "";
/// A picture of the game is taken every so many actions.
const PICTURE_EVERY: usize = 300;

/// What anyone with the code may know of a room.
#[derive(Serialize)]
pub struct Info<'a> {
    code: &'a str,
    settings: Settings,
    state: &'static str,
    seats: Vec<SeatInfo<'a>>,
    watching: usize,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SeatInfo<'a> {
    id: &'a str,
    name: &'a str,
    deck_name: &'a str,
    commanders: &'a [String],
    here: bool,
    absent: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    skins: Option<&'a Raw>,
}

/// Somebody who has just sat down: their seat, its token, and the room (JSON).
pub struct Seated {
    pub seat: String,
    pub token: String,
    pub room: String,
}

/// What a room is asked.
pub enum Ask {
    Info(oneshot::Sender<String>),
    Sit {
        name: Value,
        deck: Deck,
        tell: oneshot::Sender<Res<Seated>>,
    },
    Leave {
        token: Value,
        tell: oneshot::Sender<Res<()>>,
    },
    Start {
        token: Value,
        tell: oneshot::Sender<Res<()>>,
    },
    /// Someone connects: a player with their token, or someone watching.
    Enter {
        client: Client,
        token: Option<Value>,
        tell: oneshot::Sender<Res<()>>,
    },
    /// A message from a connection.
    Hear {
        client: u64,
        message: Box<Message>,
    },
    Exit {
        client: u64,
    },
    /// Out of memory; still on disk.
    Rest(oneshot::Sender<()>),
    /// The server is stopping.
    Stop,
}

/// A message from someone at the table. What is the engine's business stays as it came.
#[derive(Deserialize)]
pub struct Message {
    #[serde(default)]
    pub t: Value,
    pub id: Option<Raw>,
    pub room: Option<Value>,
    pub token: Option<Value>,
    action: Option<Raw>,
    holding: Option<Value>,
    /// Of a loop: how many times, that it is taken back, or whether another player's may happen.
    times: Option<Value>,
    back: Option<Value>,
    #[serde(rename = "let")]
    lets: Option<Value>,
    stops: Option<Value>,
    until: Option<Value>,
    seat: Option<Value>,
}

/// How a room is reached.
#[derive(Clone)]
pub struct Handle {
    pub ask: mpsc::UnboundedSender<Ask>,
    /// Connections in it, and when it last had anything to do (ms).
    pub busy: Arc<AtomicUsize>,
    pub touched: Arc<AtomicU64>,
}

struct Room {
    r: Record,
    shared: Arc<Shared>,
    handle: Handle,
    clients: HashMap<u64, (Client, String)>,
    /// Whether the game is open in a process, as far as this room knows.
    open: bool,
    standing: Option<Standing>,
    picture_at: usize,
    /// When the time for the decision that is being waited for is up, whose it is and at which action; and for the players, in ms.
    timer: Option<(Instant, String, u64)>,
    deadline: u64,
    away_since: HashMap<String, Instant>,
}

/// Puts a room to work.
pub fn run(record: Record, shared: Arc<Shared>) -> Handle {
    let (ask, asked) = mpsc::unbounded_channel();
    let handle = Handle { ask, busy: Arc::default(), touched: Arc::new(AtomicU64::new(now_ms())) };
    let now = Instant::now();
    let room = Room {
        picture_at: record.log.len(),
        away_since: record.seats.iter().map(|s| (s.id.clone(), now)).collect(),
        r: record,
        shared,
        handle: handle.clone(),
        clients: HashMap::new(),
        open: false,
        standing: None,
        timer: None,
        deadline: 0,
    };
    let code = room.r.code.clone();
    let task = tokio::spawn(room.work(asked));
    tokio::spawn(async move {
        // (One that breaks is taken up again from its file when somebody asks for it.)
        if let Err(e) = task.await {
            note(format!("{code}: the room broke: {e}"));
        }
    });
    handle
}

/// A name to show to others: one line, of things that can be seen.
fn text(x: &Value, most: usize, what: &str) -> Res<String> {
    let hidden = |c: char| matches!(get_general_category(c), Category::Control | Category::Format | Category::Surrogate | Category::PrivateUse | Category::Unassigned | Category::LineSeparator | Category::ParagraphSeparator);
    match x.as_str() {
        Some(s) if !s.trim().is_empty() => Ok(s.chars().filter(|&c| !hidden(c)).collect::<String>().trim().chars().take(most).collect()),
        _ => refuse(400, format!("{what} is missing.")),
    }
}

const STEPS: [&str; 12] = ["untap", "upkeep", "draw", "main1", "beginning_of_combat", "declare_attackers", "declare_blockers", "combat_damage", "end_of_combat", "main2", "end", "cleanup"];
/// When priority is passed for a seat (packages/host, stops.ts), of what somebody sent.
fn stops_from(x: Option<&Value>) -> Raw {
    let steps = |k: &str| {
        let mut out: Vec<&str> = vec![];
        for s in x.and_then(|x| x.get(k)?.as_array()).into_iter().flatten().filter_map(Value::as_str) {
            if STEPS.contains(&s) && !out.contains(&s) {
                out.push(s);
            }
        }
        out
    };
    let is = |k: &str| x.and_then(|x| x.get(k)) == Some(&Value::Bool(true));
    raw(serde_json::json!({ "mine": steps("mine"), "theirs": steps("theirs"), "skipIfNothing": is("skipIfNothing"), "hold": is("hold") }).to_string())
}

/// An action someone sent, with the player it is for: whoever sent it, unless it says.
fn action_of(sent: Option<&RawValue>, seat: &str) -> Option<String> {
    #[derive(Deserialize)]
    struct Head<'a> {
        #[serde(borrow, rename = "type")]
        kind: &'a RawValue,
        #[serde(borrow)]
        player: Option<&'a RawValue>,
    }
    let json = sent?.get();
    let head: Head = serde_json::from_str(json).ok().filter(|_| json.starts_with('{'))?;
    let is_text = |v: &RawValue| v.get().starts_with('"');
    if !is_text(head.kind) {
        return None;
    }
    if head.player.is_some_and(is_text) {
        return Some(json.to_string());
    }
    // (Of two with the same name, a reader takes the last.)
    Some(format!(r#"{},"player":"{seat}"}}"#, &json[..json.len() - 1]))
}

impl Room {
    async fn work(mut self, mut asked: mpsc::UnboundedReceiver<Ask>) {
        loop {
            let up = self.timer.as_ref().map(|t| t.0);
            let ask = tokio::select! {
                biased;
                ask = asked.recv() => match ask { Some(a) => a, None => return },
                () = tokio::time::sleep_until(up.unwrap_or_else(Instant::now)), if up.is_some() => {
                    if let Err(e) = self.time_up().await {
                        note(format!("{}: {}", self.r.code, broken(&e)));
                    }
                    continue;
                }
            };
            self.handle.touched.store(now_ms(), Ordering::Relaxed);
            match ask {
                Ask::Info(tell) => drop(tell.send(self.info())),
                Ask::Sit { name, deck, tell } => drop(tell.send(self.sit(&name, deck))),
                Ask::Leave { token, tell } => drop(tell.send(self.leave(&token))),
                Ask::Start { token, tell } => drop(tell.send(self.start(&token).await)),
                Ask::Enter { client, token, tell } => {
                    let id = client.id;
                    let r = self.enter(client, token).await;
                    // (They went while the game was being opened.)
                    if tell.send(r).is_err() {
                        self.exit(id).await;
                    }
                }
                Ask::Hear { client, message } => {
                    let Some((c, _)) = self.clients.get(&client) else { continue };
                    let c = c.clone();
                    let id = message.id.clone();
                    if let Err(e) = self.hear(&c, *message).await {
                        if let Trouble::Broken(why) = &e {
                            note(format!("{}: {why}", self.r.code));
                        }
                        self.shared.stats.refused.fetch_add(1, Ordering::Relaxed);
                        c.refuse(&id, &e);
                    }
                }
                Ask::Exit { client } => self.exit(client).await,
                Ask::Rest(done) => {
                    if self.open {
                        // (Whatever it is in the middle of: nobody waits for this.)
                        let (pool, code) = (self.shared.pool.clone(), self.r.code.clone());
                        tokio::spawn(async move { pool.ask(&code, Op::Close, r#"{"op":"close"}"#).await });
                    }
                    if let Err(e) = self.shared.store.release(&self.r.code) {
                        note(format!("{}: {e}", self.r.code));
                    }
                    let _ = done.send(());
                    return;
                }
                Ask::Stop => {
                    for (c, _) in self.clients.values() {
                        c.close(1012, "The server is starting again. Your game is kept.");
                    }
                    return;
                }
            }
        }
    }

    fn info(&self) -> String {
        let r = &self.r;
        serde_json::to_string(&Info {
            code: &r.code,
            settings: r.settings,
            state: if r.result.is_some() {
                "over"
            } else if r.setup.is_some() {
                "playing"
            } else {
                "waiting"
            },
            seats: r.seats.iter().map(|s| SeatInfo { id: &s.id, name: &s.name, deck_name: &s.deck_name, commanders: &s.commanders, here: self.is_here(&s.id), absent: r.absent.contains(&s.id), skins: s.skins.as_ref() }).collect(),
            watching: self.clients.values().filter(|(_, s)| s == SPECTATORS).count(),
        })
        .expect("a room as JSON")
    }
    fn is_here(&self, seat: &str) -> bool {
        self.clients.values().any(|(_, s)| s == seat)
    }

    fn tell_room(&self) {
        let m = Bytes::from(format!(r#"{{"t":"room","room":{}}}"#, self.info()));
        for (c, _) in self.clients.values() {
            c.send(m.clone());
        }
    }

    /// The seat a token is for.
    fn seat_of(&self, token: &Value) -> Option<String> {
        let key = key_of(token.as_str().filter(|t| t.len() <= 100)?);
        self.r.seats.iter().find(|s| bool::from(s.key.as_bytes().ct_eq(key.as_bytes()))).map(|s| s.id.clone())
    }

    // -- before the game ----------------------------------------------------------------------------------------------

    fn sit(&mut self, name: &Value, deck: Deck) -> Res<Seated> {
        if self.r.setup.is_some() {
            return refuse(409, "This game has started already.");
        }
        let Some(id) = SEATS.into_iter().find(|s| !self.r.seats.iter().any(|x| x.id == *s)) else { return refuse(409, "This table is full.") };
        let token = new_token();
        let seat =
            Seat {
                id: id.into(), name: text(name, 40, "Your name")?, deck_name: text(&deck.name, 80, "The deck’s name")?, commanders: deck.commanders, companion: deck.companion, cards: deck.cards, skins: deck.skins, key: key_of(&token)
            };
        self.shared.store.add(&self.r.code, &[Entry::Seat { seat: &seat }])?;
        self.r.seats.push(seat);
        self.r.seats.sort_by(|a, b| a.id.cmp(&b.id));
        self.away_since.insert(id.into(), Instant::now());
        self.tell_room();
        Ok(Seated { seat: id.into(), token, room: self.info() })
    }

    fn leave(&mut self, token: &Value) -> Res<()> {
        let Some(seat) = self.seat_of(token) else { return refuse(403, "That isn’t your seat.") };
        if self.r.setup.is_some() {
            return refuse(409, "The game has started: concede instead.");
        }
        self.shared.store.add(&self.r.code, &[Entry::Left { seat: &seat }])?;
        self.r.seats.retain(|s| s.id != seat);
        for (c, s) in self.clients.values() {
            if *s == seat {
                c.close(4000, "You left the table.");
            }
        }
        self.tell_room();
        Ok(())
    }

    async fn start(&mut self, token: &Value) -> Res<()> {
        if self.seat_of(token).is_none() {
            return refuse(403, "Only someone at the table can start the game.");
        }
        if self.r.setup.is_some() {
            return refuse(409, "This game has started already.");
        }
        if self.r.seats.len() < 2 {
            return refuse(409, "A game takes two players or more.");
        }
        #[derive(Serialize)]
        struct Player<'a> {
            id: &'a str,
            name: &'a str,
            deck: &'a [String],
            #[serde(skip_serializing_if = "<[_]>::is_empty")]
            commanders: &'a [String],
            #[serde(skip_serializing_if = "Option::is_none")]
            companion: Option<&'a str>,
            /// CR 603.3b: whoever plays says in what order their triggers go on the stack.
            #[serde(rename = "ordersTriggers")]
            orders_triggers: bool,
        }
        // Who sits where, and the seed: from the system's own randomness.
        let mut order: Vec<_> = self.r.seats.iter().map(|s| (random_hex::<8>(), s)).collect();
        order.sort_by(|a, b| a.0.cmp(&b.0));
        let seats: Vec<_> = order.iter().map(|(_, s)| Player { id: &s.id, name: &s.name, deck: &s.cards, commanders: &s.commanders, companion: s.companion.as_deref(), orders_triggers: true }).collect();
        let setup = raw(format!(r#"{{"seed":"{}","format":"commander","seats":{}}}"#, random_hex::<16>(), serde_json::to_string(&seats)?));
        let cards = self.shared.cards.definitions(self.r.seats.iter().flat_map(|s| s.cards.iter().chain(&s.companion)).map(String::as_str));
        let request = self.request(&setup, &cards, &[], None);
        let (shared, code) = (self.shared.clone(), self.r.code.clone());
        tokio::task::spawn_blocking(move || shared.store.put_cards(&code, &cards)).await??;
        let mut reply = self.shared.pool.ask(&self.r.code, Op::Open, &request).await;
        if !reply.ok {
            return refuse(500, format!("The game couldn’t be set up: {}", reply.error()));
        }
        let actions = std::mem::take(&mut reply.actions);
        let mut entries = vec![Entry::Start { at: now_ms(), setup: &setup }];
        if !actions.is_empty() {
            entries.push(Entry::A { a: &actions });
        }
        self.shared.store.add(&self.r.code, &entries)?;
        self.r.setup = Some(setup);
        self.r.log = actions;
        self.open = true;
        self.standing = reply.standing;
        self.tell_room();
        self.sync_all().await;
        self.clock();
        Ok(())
    }

    // -- the game -----------------------------------------------------------------------------------------------------

    fn request(&self, setup: &RawValue, cards: &str, log: &[Raw], from: Option<&RawValue>) -> String {
        fn json(x: &impl Serialize) -> String {
            serde_json::to_string(x).expect("what was read as JSON")
        }
        format!(
            r#"{{"op":"open","setup":{},"cards":{cards},"manual":{},"log":{},"stops":{},"absent":{}{}}}"#,
            setup.get(),
            self.r.settings.manual,
            json(&log),
            json(&self.r.stops),
            json(&self.r.absent),
            from.map_or(String::new(), |f| format!(r#","from":{}"#, f.get())),
        )
    }

    async fn ask_pool(&self, op: Op, request: &str) -> Reply {
        self.shared.pool.ask(&self.r.code, op, request).await
    }
    fn is_open(&self) -> bool {
        self.open && self.shared.pool.is_open(&self.r.code)
    }

    /// Has the game open in a process: played back from what was written down, if it isn't.
    async fn opened(&mut self) -> Res<()> {
        if self.is_open() {
            return Ok(());
        }
        let Some(setup) = self.r.setup.clone() else { return refuse(409, "The game hasn’t started.") };
        self.open = false;
        let (shared, code) = (self.shared.clone(), self.r.code.clone());
        let (cards, picture) = tokio::task::spawn_blocking(move || (shared.store.cards(&code), shared.store.picture(&code))).await?;
        let cards = cards.unwrap_or_else(|| raw(self.shared.cards.definitions(self.r.seats.iter().flat_map(|s| s.cards.iter().chain(&s.companion)).map(String::as_str))));
        let from = picture.filter(|p| p.n <= self.r.log.len()).map(|p| p.json);
        let request = self.request(&setup, cards.get(), &self.r.log, from.as_deref());
        let mut reply = self.ask_pool(Op::Open, &request).await;
        // A picture that can't be gone on from isn't the end: the game is still all there in its actions.
        if !reply.ok && from.is_some() {
            self.close_game().await;
            let request = self.request(&setup, cards.get(), &self.r.log, None);
            reply = self.ask_pool(Op::Open, &request).await;
        }
        if !reply.ok {
            self.close_game().await;
            return refuse(500, format!("This game can’t be taken up again: {}", reply.error()));
        }
        self.open = true;
        self.standing = reply.standing;
        self.took(reply.actions)?;
        if let Some(result) = &self.r.result
            && !self.standing.as_ref().is_some_and(|s| s.over)
        {
            self.ask_pool(Op::Other, &format!(r#"{{"op":"callOff","result":{}}}"#, result.get())).await;
        }
        // Whoever is connected goes on from a whole view again.
        self.sync_all().await;
        Ok(())
    }

    async fn close_game(&self) {
        if self.shared.pool.is_open(&self.r.code) {
            self.ask_pool(Op::Close, r#"{"op":"close"}"#).await;
        }
    }

    /// Writes down what was done.
    fn took(&mut self, actions: Vec<Raw>) -> Res<()> {
        if !actions.is_empty() {
            self.shared.store.add(&self.r.code, &[Entry::A { a: &actions }])?;
            self.r.log.extend(actions);
        }
        Ok(())
    }

    /// Asks the game something, wherever it is.
    async fn ask(&mut self, request: &str) -> Res<Reply> {
        self.opened().await?;
        let reply = self.ask_pool(Op::Other, request).await;
        if reply.ok || !reply.is_lost() {
            return Ok(reply);
        }
        self.open = false;
        // What was asked for was never done, so it isn't in the log: the game goes on from before it.
        self.opened().await?;
        Ok(Reply { error: Some("The engine broke on that and it wasn’t done. The game stands as it was before.".into()), crash: true, ..Reply::default() })
    }

    /// The same where only what came of it matters.
    async fn ask_and_settle(&mut self, request: &str) -> Res<()> {
        let reply = self.ask(request).await?;
        if reply.ok { self.settle(reply).await } else { Ok(()) }
    }

    /// What came of an action: written down, and then told to everyone, each as they saw it.
    async fn settle(&mut self, reply: Reply) -> Res<()> {
        self.took(reply.actions)?;
        if reply.standing.is_some() {
            self.standing = reply.standing;
        }
        let over = self.standing.as_ref().filter(|s| s.over).map(|s| s.result.clone().unwrap_or_else(|| raw("null".into())));
        if let Some(result) = &over
            && self.r.result.is_none()
        {
            self.shared.store.add(&self.r.code, &[Entry::End { at: now_ms(), result }])?;
            self.r.result = Some(result.clone());
            self.tell_room();
        }
        self.clock();
        let now = self.now();
        let mut messages: HashMap<&str, Bytes> = HashMap::new();
        for (c, seat) in self.clients.values() {
            // (Nothing happened, but how the game stands may be another: a loop is proposed.)
            let Some(steps) = reply.updates.get(seat) else {
                c.send(messages.entry(seat).or_insert_with(|| format!(r#"{{"t":"standing",{now}}}"#).into()).clone());
                continue;
            };
            c.send(messages.entry(seat).or_insert_with(|| format!(r#"{{"t":"steps","steps":{},{now}}}"#, steps.get()).into()).clone());
        }
        if self.r.log.len() - self.picture_at >= PICTURE_EVERY && over.is_none() {
            self.picture_at = self.r.log.len();
            let p = self.ask_pool(Op::Other, r#"{"op":"snapshot"}"#).await;
            if let (true, Some(state), Some(s)) = (p.ok, p.state, p.standing) {
                let (shared, code) = (self.shared.clone(), self.r.code.clone());
                tokio::task::spawn_blocking(move || shared.store.put_picture(&code, s.n, &state)).await??;
            }
        }
        Ok(())
    }

    fn now(&self) -> String {
        let deadline = if self.deadline > 0 { format!(r#","deadline":{}"#, self.deadline) } else { String::new() };
        format!(r#""standing":{}{deadline}"#, serde_json::to_string(&self.standing).expect("a standing as JSON"))
    }

    async fn sync(&self, c: &Client, seat: &str) {
        let reply = self.ask_pool(Op::Other, &format!(r#"{{"op":"sync","seat":"{seat}"}}"#)).await;
        let Some(view) = reply.view.as_ref().filter(|_| reply.ok) else {
            // Someone at a table without a view of it would wait for ever: they come back, and the game is opened again if it has to be.
            note(format!("{}: no view for “{seat}”: {}", self.r.code, reply.error()));
            return c.close(1012, "The table was opened again.");
        };
        c.send(format!(r#"{{"t":"sync","view":{},"stops":{},{}}}"#, view.get(), self.r.stops.get(seat).map_or("null", |s| s.get()), self.now()).into());
    }
    async fn sync_all(&self) {
        for (c, seat) in self.clients.values() {
            self.sync(c, seat).await;
        }
    }

    /// A player's time for the decision they have now.
    fn clock(&mut self) {
        self.timer = None;
        self.deadline = 0;
        let seconds = self.r.settings.clock;
        let Some(Standing { over: false, decider: Some(who), n, .. }) = &self.standing else { return };
        if seconds == 0 || self.clients.is_empty() {
            return;
        }
        let time = Duration::from_secs(seconds.into());
        self.deadline = now_ms() + time.as_millis() as u64;
        self.timer = Some((Instant::now() + time, who.clone(), *n));
    }
    async fn time_up(&mut self) -> Res<()> {
        let Some((_, who, n)) = self.timer.take() else { return Ok(()) };
        if self.standing.as_ref().is_some_and(|s| s.n == n && s.decider.as_ref() == Some(&who)) {
            self.ask_and_settle(&format!(r#"{{"op":"timeout","seat":"{who}"}}"#)).await?;
        }
        Ok(())
    }

    // -- connections --------------------------------------------------------------------------------------------------

    async fn enter(&mut self, client: Client, token: Option<Value>) -> Res<()> {
        let seat = match token.filter(|t| !t.is_null()) {
            None => None,
            Some(t) => match self.seat_of(&t) {
                Some(s) => Some(s),
                None => return refuse(403, "That seat isn’t yours, or no longer there."),
            },
        };
        if seat.is_none() && !self.r.settings.watch {
            return refuse(403, "This table isn’t open to onlookers.");
        }
        if self.r.setup.is_some() {
            self.opened().await?;
        }
        let as_ = seat.clone().unwrap_or_else(|| SPECTATORS.into());
        self.clients.insert(client.id, (client.clone(), as_.clone()));
        self.handle.busy.store(self.clients.len(), Ordering::Relaxed);
        if let Some(seat) = &seat {
            self.away_since.remove(seat);
            // Back at the table: they decide for themselves again.
            if self.r.absent.contains(seat) {
                self.set_absent(seat, false).await?;
            }
        }
        client.send(format!(r#"{{"t":"welcome","seat":{},"room":{}}}"#, serde_json::to_string(&seat)?, self.info()).into());
        self.tell_room();
        if self.r.setup.is_some() {
            self.sync(&client, &as_).await;
            if self.timer.is_none() {
                self.clock();
            }
        }
        Ok(())
    }

    async fn exit(&mut self, client: u64) {
        let Some((_, seat)) = self.clients.remove(&client) else { return };
        self.handle.busy.store(self.clients.len(), Ordering::Relaxed);
        if !self.is_here(&seat) {
            if self.is_open() {
                let mut seats: Vec<&str> = self.clients.values().map(|(_, s)| s.as_str()).collect();
                seats.sort_unstable();
                seats.dedup();
                self.ask_pool(Op::Other, &serde_json::json!({ "op": "watching", "seats": seats }).to_string()).await;
            }
            if seat != SPECTATORS {
                self.away_since.insert(seat, Instant::now());
            }
        }
        self.tell_room();
    }

    async fn set_absent(&mut self, seat: &str, absent: bool) -> Res<()> {
        self.shared.store.add(&self.r.code, &[Entry::Absent { seat, absent }])?;
        self.r.absent.retain(|s| s != seat);
        if absent {
            self.r.absent.push(seat.into());
        }
        if self.r.setup.is_some() && self.r.result.is_none() {
            self.ask_and_settle(&format!(r#"{{"op":"absent","seat":"{seat}","absent":{absent}}}"#)).await?;
        }
        self.tell_room();
        Ok(())
    }

    /// Does what someone at the table asked for, and tells them that it is done, or why it isn't.
    async fn carry_out(&mut self, c: &Client, id: &str, request: &str) -> Res<()> {
        let reply = self.ask(request).await?;
        if !reply.ok {
            c.send(format!(r#"{{"t":"refused","id":{id},"error":{}}}"#, serde_json::to_string(reply.error())?).into());
            if reply.crash {
                note(format!("{}: the engine broke on {}: {}", self.r.code, request.chars().take(300).collect::<String>(), reply.error()));
            }
            return Ok(());
        }
        self.settle(reply).await?;
        c.send(format!(r#"{{"t":"done","id":{id}}}"#).into());
        Ok(())
    }

    /// A message from someone at the table.
    async fn hear(&mut self, c: &Client, m: Message) -> Res<()> {
        let seat = match self.clients.get(&c.id) {
            Some((_, s)) if s != SPECTATORS => s.clone(),
            _ => return refuse(403, "You’re watching: only the players can do that."),
        };
        let id = m.id.as_ref().map_or("null", |i| i.get());
        match m.t.as_str() {
            Some("act") => {
                let Some(action) = action_of(m.action.as_deref(), &seat) else { return refuse(400, "That isn’t an action.") };
                let holding = if m.holding == Some(Value::Bool(true)) { r#","holding":true"# } else { "" };
                self.carry_out(c, id, &format!(r#"{{"op":"act","seat":"{seat}","action":{action}{holding}}}"#)).await
            }
            // CR 732.2: going round something again and again, which the others let happen or don't.
            Some("loop") => {
                let mut request = serde_json::json!({ "op": "loop", "seat": seat });
                if let Some(lets) = m.lets.as_ref().and_then(Value::as_bool) {
                    request["let"] = lets.into();
                } else if m.back == Some(Value::Bool(true)) {
                    request["back"] = true.into();
                } else if let Some(times) = m.times.as_ref().and_then(Value::as_u64) {
                    request["times"] = times.into();
                }
                self.carry_out(c, id, &request.to_string()).await
            }
            Some("stops") => {
                let stops = stops_from(m.stops.as_ref());
                self.shared.store.add(&self.r.code, &[Entry::Stops { seat: &seat, stops: &stops }])?;
                let request = format!(r#"{{"op":"stops","seat":"{seat}","stops":{}}}"#, stops.get());
                self.r.stops.insert(seat, stops);
                if self.r.setup.is_none() || self.r.result.is_some() {
                    return Ok(());
                }
                self.ask_and_settle(&request).await
            }
            Some("until") => {
                let turn = m.until.as_ref().and_then(|u| u.get("turn")?.as_i64());
                let step = m.until.as_ref().and_then(|u| u.get("step")?.as_str());
                let until = match (turn, step) {
                    (None, _) => Value::Null,
                    (Some(turn), None) => serde_json::json!({ "player": seat, "turn": turn }),
                    (Some(turn), Some(step)) => serde_json::json!({ "player": seat, "turn": turn, "step": step }),
                };
                self.ask_and_settle(&format!(r#"{{"op":"until","seat":"{seat}","until":{until}}}"#)).await
            }
            Some("absent") => {
                let who = m.seat.as_ref().and_then(Value::as_str).unwrap_or_default().to_string();
                if who == seat || !self.r.seats.iter().any(|s| s.id == who) {
                    return refuse(400, "There is no such player.");
                }
                if self.away_since.get(&who).is_none_or(|t| t.elapsed() < self.shared.away) {
                    return refuse(409, "They have to have been away for a minute before you play on without them.");
                }
                self.set_absent(&who, true).await
            }
            Some("hang") => {
                self.ask(r#"{"op":"hang"}"#).await?;
                c.send(format!(r#"{{"t":"refused","id":{id},"error":"It hung, and the game was opened again."}}"#).into());
                Ok(())
            }
            _ => refuse(400, "There is no such message."),
        }
    }
}

fn broken(e: &Trouble) -> &str {
    match e {
        Trouble::Broken(why) => why,
        Trouble::Refusal(r) => &r.message,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_one_line_of_things_that_can_be_seen() {
        let t = |s: &str| text(&Value::String(s.into()), 5, "It").ok();
        assert_eq!(t("  A\u{202e}n\nn \u{0}").as_deref(), Some("Ann"));
        assert_eq!(t("abcdefgh").as_deref(), Some("abcde"));
        assert_eq!(t(" \n"), None);
        assert!(text(&Value::Null, 5, "It").is_err());
    }

    #[test]
    fn an_action_is_whoevers_sent_it_unless_it_says() {
        let of = |s: &str| action_of(Some(&raw(s.into())), "p2");
        assert_eq!(of(r#"{"type":"pass"}"#).as_deref(), Some(r#"{"type":"pass","player":"p2"}"#));
        assert_eq!(of(r#"{"type":"pass","player":"p1"}"#).as_deref(), Some(r#"{"type":"pass","player":"p1"}"#));
        let v: Value = serde_json::from_str(&of(r#"{"player":7,"type":"pass"}"#).unwrap()).unwrap();
        assert_eq!(v["player"], "p2");
        for junk in ["null", "7", "[]", r#""x""#, "{}", r#"{"type":7}"#] {
            assert_eq!(of(junk), None);
        }
        assert_eq!(action_of(None, "p2"), None);
    }

    #[test]
    fn stops_are_only_ever_steps() {
        let s = stops_from(Some(&serde_json::json!({ "mine": ["main1", "main1", "nope", 3], "theirs": "all", "hold": true, "skipIfNothing": 1 })));
        assert_eq!(serde_json::from_str::<Value>(s.get()).unwrap(), serde_json::json!({ "mine": ["main1"], "theirs": [], "hold": true, "skipIfNothing": false }));
    }
}
