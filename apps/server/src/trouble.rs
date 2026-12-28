//! What goes wrong: things a person did that can't be done, said to them as they are; and everything else, which is noted
//! here and which they are only told of.

pub struct Refusal {
    pub status: u16,
    pub message: String,
}

pub enum Trouble {
    Refusal(Refusal),
    Broken(String),
}

pub type Res<T> = Result<T, Trouble>;

/// Said to whoever ran into something that is broken here.
pub const BROKEN: &str = "Something went wrong here. It has been noted.";

pub fn refuse<T>(status: u16, message: impl Into<String>) -> Res<T> {
    Err(Trouble::Refusal(Refusal { status, message: message.into() }))
}

impl Trouble {
    /// What they are told.
    pub fn said(&self) -> (u16, &str) {
        match self {
            Trouble::Refusal(r) => (r.status, &r.message),
            Trouble::Broken(_) => (500, BROKEN),
        }
    }
}

impl From<std::io::Error> for Trouble {
    fn from(e: std::io::Error) -> Self {
        Trouble::Broken(e.to_string())
    }
}
impl From<serde_json::Error> for Trouble {
    fn from(e: serde_json::Error) -> Self {
        Trouble::Broken(e.to_string())
    }
}
impl From<tokio::task::JoinError> for Trouble {
    fn from(e: tokio::task::JoinError) -> Self {
        Trouble::Broken(e.to_string())
    }
}

/// A line of the server's log.
pub fn note(text: impl AsRef<str>) {
    println!("{} {}", humantime::format_rfc3339_millis(std::time::SystemTime::now()), text.as_ref());
}
