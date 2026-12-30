//! Rooms on disk. Each is a file that is only ever added to: a line of JSON for everything that happened, written before
//! anyone is told of it — so a server that stops at any moment, by any cause, knows after it starts again everything it had
//! told anyone. A line cut short by the stop is the one nobody was told of, and is dropped.
//!
//! Beside it: the definitions of the cards the game started with (a newer card database mustn't change a game under way), and
//! now and then a picture of the game, so that a long one needn't be played back from its first action.

use std::borrow::Cow;
use std::collections::{BTreeMap, HashMap};
use std::fs::{File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::SystemTime;

use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;
use sha2::{Digest, Sha256};

use crate::trouble::{Res, Trouble};

pub type Raw = Box<RawValue>;
pub fn raw(json: String) -> Raw {
    RawValue::from_string(json).expect("JSON made here")
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Seat {
    pub id: String,
    pub name: String,
    pub deck_name: String,
    pub commanders: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub companion: Option<String>,
    pub cards: Vec<String>,
    /// Printings by card name, for the other players' screens: nothing here is read.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub skins: Option<Raw>,
    /// What the seat's token hashes to: whoever has the token is the player.
    pub key: String,
}

#[derive(Clone, Copy, Serialize, Deserialize)]
pub struct Settings {
    /// Seconds a player has for a decision before it is made for them (0: as long as they like).
    pub clock: u32,
    /// Moving cards and changing life totals by hand.
    pub manual: bool,
    /// Whether people who aren't playing may watch.
    pub watch: bool,
}

/// A line of a room's file, as it is written.
#[derive(Serialize)]
#[serde(tag = "k", rename_all = "lowercase")]
pub enum Entry<'a> {
    Room {
        v: u8,
        code: &'a str,
        at: u64,
        settings: Settings,
    },
    Seat {
        seat: &'a Seat,
    },
    Left {
        seat: &'a str,
    },
    Start {
        at: u64,
        setup: &'a RawValue,
    },
    /// Actions, in the order they were taken.
    A {
        a: &'a [Raw],
    },
    Stops {
        seat: &'a str,
        stops: &'a RawValue,
    },
    Absent {
        seat: &'a str,
        absent: bool,
    },
    End {
        at: u64,
        result: &'a RawValue,
    },
}

/// The same as it is read: whatever its kind has.
#[derive(Deserialize)]
struct Line<'a> {
    #[serde(borrow)]
    k: Cow<'a, str>,
    code: Option<String>,
    settings: Option<Settings>,
    #[serde(borrow)]
    seat: Option<&'a RawValue>,
    #[serde(borrow)]
    setup: Option<&'a RawValue>,
    #[serde(borrow)]
    a: Option<Vec<&'a RawValue>>,
    #[serde(borrow)]
    stops: Option<&'a RawValue>,
    absent: Option<bool>,
    #[serde(borrow)]
    result: Option<&'a RawValue>,
}

/// A room as its file has it.
pub struct Record {
    pub code: String,
    pub settings: Settings,
    pub seats: Vec<Seat>,
    pub setup: Option<Raw>,
    pub log: Vec<Raw>,
    pub stops: BTreeMap<String, Raw>,
    pub absent: Vec<String>,
    pub result: Option<Raw>,
}

/// A picture of a game: how many actions it is of, and the whole of it as JSON.
pub struct Picture {
    pub n: usize,
    pub json: Raw,
}

fn random<const N: usize>() -> [u8; N] {
    let mut b = [0; N];
    getrandom::fill(&mut b).expect("the system's randomness");
    b
}
pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
pub fn random_hex<const N: usize>() -> String {
    hex(&random::<N>())
}
pub fn new_token() -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(random::<24>())
}
pub fn key_of(token: &str) -> String {
    hex(&Sha256::digest(token.as_bytes()))
}
/// Letters and digits that can't be taken for one another.
const LETTERS: &[u8] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";
pub fn new_code() -> String {
    random::<6>().iter().map(|&b| LETTERS[b as usize % LETTERS.len()] as char).collect()
}
pub fn is_code(s: &str) -> bool {
    s.len() == 6 && s.bytes().all(|b| LETTERS.contains(&b))
}
pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

struct Open {
    file: File,
    dirty: AtomicBool,
}

pub struct Store {
    dir: PathBuf,
    files: Mutex<HashMap<String, Arc<Open>>>,
}

impl Store {
    pub fn new(data_dir: &Path) -> std::io::Result<Store> {
        let dir = data_dir.join("rooms");
        std::fs::create_dir_all(&dir)?;
        Ok(Store { dir, files: Mutex::default() })
    }

    fn path(&self, code: &str, end: &str) -> PathBuf {
        assert!(is_code(code), "that isn't a room code");
        self.dir.join(format!("{code}.{end}"))
    }
    fn log_path(&self, code: &str) -> PathBuf {
        self.path(code, "jsonl")
    }

    pub fn exists(&self, code: &str) -> bool {
        self.log_path(code).exists()
    }

    pub fn codes(&self) -> std::io::Result<Vec<String>> {
        Ok(std::fs::read_dir(&self.dir)?.filter_map(|e| Some(e.ok()?.file_name().into_string().ok()?.strip_suffix(".jsonl")?.to_string())).filter(|c| is_code(c)).collect())
    }

    /// Adds to a room's file. When this returns, what it says has happened: the system has it, and the disk itself within a
    /// second (`sync`), so a server that dies loses nothing.
    pub fn add(&self, code: &str, entries: &[Entry]) -> Res<()> {
        let mut data = vec![];
        for e in entries {
            serde_json::to_writer(&mut data, e)?;
            data.push(b'\n');
        }
        let open = {
            let mut files = self.files.lock().unwrap();
            match files.get(code) {
                Some(f) => f.clone(),
                None => {
                    let file = OpenOptions::new().append(true).create(true).open(self.log_path(code))?;
                    files.entry(code.to_string()).or_insert(Arc::new(Open { file, dirty: AtomicBool::new(false) })).clone()
                }
            }
        };
        (&open.file).write_all(&data)?;
        open.dirty.store(true, Ordering::Release);
        Ok(())
    }

    /// Has the disk write down what the system has been given since the last time.
    pub fn sync(&self) -> std::io::Result<()> {
        let files: Vec<_> = self.files.lock().unwrap().values().cloned().collect();
        for f in files {
            if f.dirty.swap(false, Ordering::AcqRel) {
                f.file.sync_data()?;
            }
        }
        Ok(())
    }

    pub fn read(&self, code: &str) -> Res<Option<Record>> {
        let path = self.log_path(code);
        let mut bytes = match std::fs::read(&path) {
            Ok(b) => b,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(e.into()),
        };
        // A last line without its end was being written as the server stopped: nobody was told of it.
        let whole = bytes.iter().rposition(|&b| b == b'\n').map_or(0, |i| i + 1);
        if whole < bytes.len() {
            OpenOptions::new().write(true).open(&path)?.set_len(whole as u64)?;
            bytes.truncate(whole);
        }
        let mut room: Option<Record> = None;
        for (i, line) in bytes.split(|&b| b == b'\n').filter(|l| !l.is_empty()).enumerate() {
            let bad = |what: &str| Trouble::Broken(format!("{code}, line {}: {what}", i + 1));
            let e: Line = serde_json::from_slice(line).map_err(|e| bad(&e.to_string()))?;
            if e.k == "room" {
                room = Some(Record { code: e.code.ok_or_else(|| bad("no code"))?, settings: e.settings.ok_or_else(|| bad("no settings"))?, seats: vec![], setup: None, log: vec![], stops: BTreeMap::new(), absent: vec![], result: None });
                continue;
            }
            let Some(r) = room.as_mut() else { return Ok(None) };
            let seat = || e.seat.ok_or_else(|| bad("no seat"));
            let id = || seat().and_then(|s| Ok(serde_json::from_str::<String>(s.get())?));
            let own = |x: Option<&RawValue>, what: &str| x.map(|v| v.to_owned()).ok_or_else(|| bad(what));
            match &*e.k {
                "seat" => {
                    let s: Seat = serde_json::from_str(seat()?.get())?;
                    r.seats.retain(|x| x.id != s.id);
                    r.seats.push(s);
                }
                "left" => {
                    let id = id()?;
                    r.seats.retain(|x| x.id != id);
                }
                "start" => r.setup = Some(own(e.setup, "no setup")?),
                "a" => r.log.extend(e.a.unwrap_or_default().into_iter().map(|a| a.to_owned())),
                "stops" => {
                    r.stops.insert(id()?, own(e.stops, "no stops")?);
                }
                "absent" => {
                    let id = id()?;
                    r.absent.retain(|x| *x != id);
                    if e.absent == Some(true) {
                        r.absent.push(id);
                    }
                }
                "end" => r.result = Some(own(e.result, "no result")?),
                _ => {}
            }
        }
        if let Some(r) = room.as_mut() {
            r.seats.sort_by(|a, b| a.id.cmp(&b.id));
        }
        Ok(room)
    }

    /// Written whole or not at all: to another name first, and then put in place.
    fn put(&self, path: &Path, json: &str) -> Res<()> {
        let temp = path.with_extension(format!("{}.tmp", std::process::id()));
        let mut gz = flate2::write::GzEncoder::new(File::create(&temp)?, flate2::Compression::default());
        gz.write_all(json.as_bytes())?;
        gz.finish()?;
        Ok(std::fs::rename(&temp, path)?)
    }
    /// None where there is none, or none that can be read: neither is ever the only copy of anything.
    fn get(&self, path: &Path) -> Option<Raw> {
        let mut text = String::new();
        flate2::read::MultiGzDecoder::new(File::open(path).ok()?).read_to_string(&mut text).ok()?;
        RawValue::from_string(text).ok()
    }

    pub fn put_cards(&self, code: &str, cards: &str) -> Res<()> {
        self.put(&self.path(code, "cards.gz"), cards)
    }
    pub fn cards(&self, code: &str) -> Option<Raw> {
        self.get(&self.path(code, "cards.gz"))
    }
    pub fn put_picture(&self, code: &str, n: u64, state: &RawValue) -> Res<()> {
        self.put(&self.path(code, "picture.gz"), &format!(r#"{{"n":{n},"state":{}}}"#, state.get()))
    }
    pub fn picture(&self, code: &str) -> Option<Picture> {
        #[derive(Deserialize)]
        struct Of {
            n: usize,
        }
        let json = self.get(&self.path(code, "picture.gz"))?;
        let Of { n } = serde_json::from_str(json.get()).ok()?;
        Some(Picture { n, json })
    }

    /// When something was last written of a room.
    pub fn touched_at(&self, code: &str) -> Option<SystemTime> {
        std::fs::metadata(self.log_path(code)).ok()?.modified().ok()
    }

    /// Lets go of a room's file (it is opened again when there is something to add).
    pub fn release(&self, code: &str) -> std::io::Result<()> {
        let open = self.files.lock().unwrap().remove(code);
        open.map_or(Ok(()), |f| f.file.sync_data())
    }

    pub fn remove(&self, code: &str) -> std::io::Result<()> {
        self.release(code)?;
        for end in ["jsonl", "cards.gz", "picture.gz"] {
            match std::fs::remove_file(self.path(code, end)) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e),
                _ => {}
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> (Store, PathBuf) {
        let dir = std::env::temp_dir().join(format!("mtg-store-{}", random_hex::<6>()));
        (Store::new(&dir).unwrap(), dir)
    }
    fn seat(id: &str) -> Seat {
        Seat { id: id.into(), name: "Ann".into(), deck_name: "Bears".into(), commanders: vec![], companion: None, cards: vec!["Forest".into()], skins: None, key: key_of("t") }
    }

    #[test]
    fn codes_and_keys_are_what_they_were() {
        assert!((0..200).all(|_| is_code(&new_code())));
        assert!(!is_code("ABCDE1") && !is_code("ABCDEFG") && !is_code("../../"));
        assert_eq!(key_of("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert_eq!(new_token().len(), 32);
    }

    #[test]
    fn a_room_is_read_back_as_it_was_written() {
        let (s, dir) = store();
        let code = "ABCDEF";
        let settings = Settings { clock: 5, manual: true, watch: false };
        s.add(code, &[Entry::Room { v: 1, code, at: 1, settings }, Entry::Seat { seat: &seat("p2") }, Entry::Seat { seat: &seat("p1") }, Entry::Left { seat: "p2" }, Entry::Seat { seat: &seat("p2") }]).ok().unwrap();
        s.add(code, &[Entry::Start { at: 2, setup: &raw(r#"{"seed":"x"}"#.into()) }, Entry::A { a: &[raw(r#"{"type":"pass"}"#.into()), raw("{}".into())] }]).ok().unwrap();
        s.add(code, &[Entry::Stops { seat: "p1", stops: &raw("{}".into()) }, Entry::Absent { seat: "p1", absent: true }, Entry::Absent { seat: "p2", absent: true }, Entry::Absent { seat: "p1", absent: false }]).ok().unwrap();
        s.sync().unwrap();
        // A line cut off in the middle is dropped, from the file as well.
        std::fs::OpenOptions::new().append(true).open(s.log_path(code)).unwrap().write_all(br#"{"k":"a","a":[{"type":"pa"#).unwrap();
        for _ in 0..2 {
            let r = s.read(code).ok().unwrap().unwrap();
            assert_eq!(r.seats.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), ["p1", "p2"]);
            assert_eq!((r.log.len(), r.settings.clock, r.absent, r.result.is_none()), (2, 5, vec!["p2".to_string()], true));
            assert!(r.stops.contains_key("p1"));
        }
        s.add(code, &[Entry::End { at: 3, result: &raw(r#"{"winner":null}"#.into()) }]).ok().unwrap();
        assert!(s.read(code).ok().unwrap().unwrap().result.is_some());
        assert!(s.read("ZZZZZZ").ok().unwrap().is_none());

        s.put_picture(code, 7, &raw("[1]".into())).ok().unwrap();
        assert_eq!(s.picture(code).unwrap().n, 7);
        std::fs::write(s.path(code, "picture.gz"), b"not gzip").unwrap();
        assert!(s.picture(code).is_none());
        assert_eq!(s.codes().unwrap(), [code]);
        s.remove(code).unwrap();
        assert!(s.codes().unwrap().is_empty() && s.picture(code).is_none());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
