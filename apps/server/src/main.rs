//! The game server. It serves the web app, opens tables, holds the connections and writes everything down; the games
//! themselves are played in processes of their own by the rules engine, which is the web app's (games/, in TypeScript).

mod cards;
mod config;
mod limits;
mod pool;
mod room;
mod rooms;
mod socket;
mod store;
mod trouble;
mod web;

use std::sync::Arc;
use std::time::Duration;

use trouble::note;

async fn run() -> Result<(), String> {
    let config = config::Config::from_env()?;
    let path = config.cards.clone();
    let cards = tokio::task::spawn_blocking(move || cards::Cards::load(&path)).await.map_err(|e| e.to_string())??;
    let store = store::Store::new(&config.data_dir).map_err(|e| format!("{}: {e}", config.data_dir.display()))?;
    let kept = std::fs::canonicalize(&config.data_dir).unwrap_or_else(|_| config.data_dir.clone());
    let pool = pool::Pool::start(&config.node, &config.games, config.workers, config.action_time).await?;
    let (host, port, workers, away) = (config.host.clone(), config.port, config.workers, config.away);
    let shared = Arc::new(rooms::Shared { cards, store, pool, stats: Default::default(), away });
    let rooms = Arc::new(rooms::Rooms::new(shared.clone(), config).map_err(|e| e.to_string())?);
    let web = web::Web::new(rooms.clone()).map_err(|e| format!("the web app: {e}"))?;
    let listener = tokio::net::TcpListener::bind((host.as_str(), port)).await.map_err(|e| format!("listening on {host}:{port}: {e}"))?;
    let port = listener.local_addr().map_or(port, |a| a.port());
    note(format!("listening on {host}:{port} with {} cards, {workers} game processes, {} rooms kept in {}", shared.cards.count, rooms.size(), kept.display()));
    rooms.look_after();
    tokio::select! {
        () = web.serve(listener) => {}
        why = asked_to_stop() => note(format!("stopping: {why}")),
    }
    // Whoever is connected is told, what is written is put on the disk, and that is all there is to lose.
    rooms.stop().await;
    tokio::time::sleep(Duration::from_millis(200)).await;
    shared.store.sync().map_err(|e| e.to_string())?;
    shared.pool.close();
    tokio::time::sleep(Duration::from_millis(50)).await;
    Ok(())
}

async fn asked_to_stop() -> &'static str {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        let (mut term, mut int) = (signal(SignalKind::terminate()).expect("signals"), signal(SignalKind::interrupt()).expect("signals"));
        tokio::select! {
            _ = term.recv() => "SIGTERM",
            _ = int.recv() => "SIGINT",
        }
    }
    #[cfg(not(unix))]
    {
        let _ = tokio::signal::ctrl_c().await;
        "Ctrl+C"
    }
}

fn main() {
    let runtime = tokio::runtime::Builder::new_multi_thread().enable_all().build().expect("a runtime");
    let r = runtime.block_on(run());
    runtime.shutdown_timeout(Duration::from_secs(1));
    if let Err(e) = r {
        note(e);
        std::process::exit(1);
    }
}
