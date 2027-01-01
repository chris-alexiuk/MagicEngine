//! The card database: which names there are, and each card's definition as it is written in the file. Nothing here reads a
//! definition; a game is given those of its own cards.

use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::Path;

use serde::Deserialize;
use serde_json::value::RawValue;

#[derive(Deserialize)]
struct File {
    #[serde(borrow)]
    cards: Vec<&'static RawValue>,
    #[serde(borrow, default)]
    tokens: Vec<&'static RawValue>,
}
#[derive(Deserialize)]
struct Head {
    name: String,
    faces: Vec<Face>,
    #[serde(default)]
    automation: String,
}
#[derive(Deserialize)]
struct Face {
    name: String,
    #[serde(default)]
    types: Vec<String>,
    #[serde(default)]
    subtypes: Vec<String>,
}

struct Card {
    name: String,
    definition: &'static RawValue,
}

pub struct Cards {
    all: Vec<Card>,
    /// By name, and by the name of a face where no card is called that.
    by: HashMap<String, usize>,
    /// Dungeons start outside the game (CR 309.2), Attractions in decks of their own (CR 717.2), and sticker sheets aren't cards
    /// (CR 123.2): every game knows them.
    dungeons: Vec<Card>,
    pub count: usize,
}

impl Cards {
    pub fn load(path: &Path) -> Result<Cards, String> {
        let at = |e: std::io::Error| format!("{}: {e}", path.display());
        let raw = std::fs::read(path).map_err(at)?;
        let text = if raw.starts_with(&[0x1f, 0x8b]) {
            let mut out = String::new();
            flate2::read::MultiGzDecoder::new(&raw[..]).read_to_string(&mut out).map_err(at)?;
            out
        } else {
            String::from_utf8(raw).map_err(|e| format!("{}: {e}", path.display()))?
        };
        // (Read once and used for as long as the server runs.)
        Self::from(Box::leak(text.into_boxed_str())).map_err(|e| format!("{}: {e}", path.display()))
    }

    fn from(text: &'static str) -> Result<Cards, serde_json::Error> {
        let file: File = serde_json::from_str(text)?;
        let count = file.cards.len();
        let mut out = Cards { all: Vec::with_capacity(count), by: HashMap::with_capacity(count), dungeons: vec![], count };
        let mut faces = vec![];
        for (i, definition) in file.cards.into_iter().chain(file.tokens).enumerate() {
            let head: Head = serde_json::from_str(definition.get())?;
            let is = |f: &Face| f.types.iter().any(|t| t == "Dungeon" || t == "Stickers") || (head.automation == "full" && f.subtypes.iter().any(|t| t == "Attraction"));
            if head.faces.first().is_some_and(is) {
                out.dungeons.push(Card { name: head.name.clone(), definition });
            }
            if i < count {
                out.by.insert(head.name.clone(), i);
                faces.push(head.faces.into_iter().map(|f| f.name).collect::<Vec<_>>());
                out.all.push(Card { name: head.name, definition });
            }
        }
        for (i, names) in faces.into_iter().enumerate() {
            for n in names {
                out.by.entry(n).or_insert(i);
            }
        }
        Ok(out)
    }

    /// The full name of the card called this.
    pub fn name(&self, called: &str) -> Option<&str> {
        self.by.get(called).map(|&i| self.all[i].name.as_str())
    }

    /// The definitions of these cards (and the dungeons) by name, as JSON.
    pub fn definitions<'a>(&self, names: impl Iterator<Item = &'a str>) -> String {
        let mut had = HashSet::new();
        let mut out = String::from("{");
        let mut put = |name: &str, definition: &RawValue| {
            if out.len() > 1 {
                out.push(',');
            }
            out.push_str(&serde_json::to_string(name).unwrap());
            out.push(':');
            out.push_str(definition.get());
        };
        for c in &self.dungeons {
            if had.insert(c.name.clone()) {
                put(&c.name, c.definition);
            }
        }
        for n in names {
            if let Some(&i) = self.by.get(n)
                && had.insert(n.to_string())
            {
                put(n, self.all[i].definition);
            }
        }
        out.push('}');
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_cards_by_name_and_by_face() {
        let c = Cards::from(
            r#"{"schema":3,"cards":[{"name":"Fire // Ice","faces":[{"name":"Fire","types":["Instant"]},{"name":"Ice","types":["Instant"]}]},{"name":"Ice","faces":[{"name":"Ice","types":["Land"]}],"x":{"y":[1]}}],
                "tokens":[{"name":"Undercity","faces":[{"name":"Undercity","types":["Dungeon"]}]}]}"#,
        )
        .unwrap();
        assert_eq!((c.count, c.name("Fire"), c.name("Ice"), c.name("Undercity")), (2, Some("Fire // Ice"), Some("Ice"), None));
        let d: serde_json::Value = serde_json::from_str(&c.definitions(["Ice", "Ice", "Nothing"].into_iter())).unwrap();
        assert_eq!(d.as_object().unwrap().keys().collect::<Vec<_>>(), ["Ice", "Undercity"]);
        assert_eq!(d["Ice"]["x"]["y"][0], 1);
    }
}
