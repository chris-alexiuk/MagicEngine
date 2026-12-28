//! How the server runs, from the environment.

use std::path::PathBuf;
use std::time::Duration;

pub struct Config {
    pub port: u16,
    pub host: String,
    /// Where games are kept.
    pub data_dir: PathBuf,
    /// The compiled card database.
    pub cards: PathBuf,
    /// A built web app to serve as well, if there is one.
    pub web_dir: Option<PathBuf>,
    /// Processes that games run in, the program they run, and what runs it.
    pub workers: usize,
    pub games: PathBuf,
    pub node: String,
    /// How long a game may take over one action before its process is given up on.
    pub action_time: Duration,
    /// Rooms there may be in all, and open for one address in an hour.
    pub max_rooms: usize,
    pub rooms_per_hour: f64,
    /// Requests a second from one address (opening, joining, starting: playing goes over a connection).
    pub requests_per_second: f64,
    /// Connections in all, and from one address.
    pub max_connections: usize,
    pub connections_per_address: usize,
    /// How long a room nobody touches is kept.
    pub keep: Duration,
    /// Behind a proxy that says who is calling (X-Forwarded-For).
    pub trust_proxy: bool,
    /// How long a player has to have been away before the others may play on without them.
    pub away: Duration,
}

impl Config {
    pub fn from_env() -> Result<Config, String> {
        Self::from(|name| std::env::var(name).ok(), std::thread::available_parallelism().map_or(1, |n| n.get()))
    }

    fn from(env: impl Fn(&str) -> Option<String>, cores: usize) -> Result<Config, String> {
        let get = |name: &str| env(name).filter(|v| !v.is_empty());
        let num = |name: &str, d: f64| match get(name) {
            None => Ok(d),
            Some(v) => match v.trim().parse::<f64>() {
                Ok(n) if n.is_finite() && n >= 0.0 => Ok(n),
                _ => Err(format!("{name} has to be a number, not “{v}”.")),
            },
        };
        let port = num("PORT", 8787.0)?;
        if port > 65535.0 {
            return Err(format!("PORT has to be a port, not {port}."));
        }
        // Beside the program, or as it is built (target/release/server, dist/games.mjs).
        let games = get("GAMES").map(PathBuf::from).unwrap_or_else(|| {
            let here = std::env::current_exe().ok().and_then(|p| p.parent().map(PathBuf::from)).unwrap_or_default();
            [here.join("games.mjs"), here.join("../../dist/games.mjs")].into_iter().find(|p| p.exists()).unwrap_or_else(|| here.join("games.mjs"))
        });
        Ok(Config {
            port: port as u16,
            host: get("HOST").unwrap_or_else(|| "0.0.0.0".into()),
            data_dir: get("DATA_DIR").unwrap_or_else(|| "./data".into()).into(),
            cards: get("CARDS").unwrap_or_else(|| "../web/public/cards.json.gz".into()).into(),
            web_dir: get("WEB_DIR").map(PathBuf::from),
            workers: num("WORKERS", cores.saturating_sub(1) as f64)?.max(1.0) as usize,
            games,
            node: get("NODE").unwrap_or_else(|| "node".into()),
            action_time: Duration::from_millis(num("ACTION_TIME_MS", 15_000.0)? as u64),
            max_rooms: num("MAX_ROOMS", 2000.0)? as usize,
            rooms_per_hour: num("ROOMS_PER_HOUR", 30.0)?,
            requests_per_second: num("REQUESTS_PER_SECOND", 5.0)?,
            max_connections: num("MAX_CONNECTIONS", 5000.0)? as usize,
            connections_per_address: num("CONNECTIONS_PER_ADDRESS", 40.0)? as usize,
            keep: Duration::from_secs_f64(num("KEEP_HOURS", 24.0 * 14.0)? * 3600.0),
            trust_proxy: get("TRUST_PROXY").as_deref() == Some("1"),
            away: if get("TEST_HOOKS").as_deref() == Some("1") { Duration::from_millis(50) } else { Duration::from_secs(60) },
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_environment() {
        let c = Config::from(|n| (n == "PORT").then(|| "99".into()), 4).ok().unwrap();
        assert_eq!((c.port, c.workers, c.max_rooms), (99, 3, 2000));
        assert_eq!(Config::from(|n| (n == "WORKERS").then(|| "0".into()), 1).ok().unwrap().workers, 1);
        assert!(Config::from(|n| (n == "PORT").then(|| "soon".into()), 4).err().unwrap().contains("PORT has to be a number"));
        assert!(Config::from(|n| (n == "KEEP_HOURS").then(|| "-1".into()), 4).is_err());
    }
}
