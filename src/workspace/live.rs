use super::*;
use axum::{
    extract::{
        Query, State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    http::{HeaderMap, header},
    response::Response,
};
use serde::Deserialize;
use std::{
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{
    sync::watch,
    time::{interval, timeout},
};

struct Tab {
    member: i32,
    edition: Option<i32>,
    wake: watch::Sender<()>,
}
// One coalesced invalidation per tab. Only authorized HTTP reads carry data.
#[derive(Clone, Default)]
pub(crate) struct Presence(Arc<Mutex<Vec<Tab>>>);
impl Presence {
    pub(super) fn refresh(&self, ids: &[i32]) {
        for tab in self
            .0
            .lock()
            .unwrap()
            .iter()
            .filter(|t| ids.contains(&t.member))
        {
            let _ = tab.wake.send(());
        }
    }
    pub(super) fn online(&self, edition: Option<i32>) -> Vec<i32> {
        let mut ids: Vec<_> = self
            .0
            .lock()
            .unwrap()
            .iter()
            .filter(|t| edition.is_none() || t.edition == edition)
            .map(|t| t.member)
            .collect();
        ids.sort_unstable();
        ids.dedup();
        ids
    }
    fn join(&self, member: i32, edition: Option<i32>) -> Option<watch::Receiver<()>> {
        let mut tabs = self.0.lock().unwrap();
        if tabs.iter().filter(|t| t.member == member).count() >= 12 {
            return None;
        }
        let (wake, rx) = watch::channel(());
        tabs.push(Tab {
            wake,
            member,
            edition,
        });
        for t in tabs.iter() {
            let _ = t.wake.send(());
        }
        Some(rx)
    }
    fn leave(&self) {
        let mut tabs = self.0.lock().unwrap();
        tabs.retain(|t| !t.wake.is_closed());
        for t in tabs.iter() {
            let _ = t.wake.send(());
        }
    }
}
#[derive(Deserialize, Clone, Copy)]
pub(super) struct Watch {
    member: i32,
    edition: Option<i32>,
}
impl Watch {
    async fn allowed(self, app: &App, h: &HeaderMap) -> Result<()> {
        if auth::active(app, h).await?.0 != self.member {
            return Err(MISSING);
        }
        if let Some(id) = self.edition {
            sqlx::query("SELECT 1 FROM edition_access WHERE edition=$1 AND member=$2")
                .bind(id)
                .bind(self.member)
                .fetch_optional(&app.pool)
                .await?
                .ok_or(MISSING)?;
        }
        Ok(())
    }
}
pub(super) async fn connect(
    State(app): State<App>,
    h: HeaderMap,
    Query(q): Query<Watch>,
    ws: WebSocketUpgrade,
) -> Result<Response> {
    if h.get(header::ORIGIN).and_then(|s| s.to_str().ok()) != Some(&app.origin) {
        return Err(Error::denied("Request origin rejected."));
    }
    q.allowed(&app, &h).await?;
    Ok(ws
        .max_frame_size(256)
        .max_message_size(256)
        .on_upgrade(move |socket| run(socket, app, q, h)))
}
async fn run(mut socket: WebSocket, app: App, q: Watch, h: HeaderMap) {
    let Some(mut wake) = app.live.join(q.member, q.edition) else {
        return;
    };
    let mut heartbeat = interval(Duration::from_secs(20));
    let mut alive = true;
    loop {
        let frame = tokio::select! {
            msg=socket.recv()=>match msg{
                Some(Ok(Message::Pong(_)))=>{alive=true;continue},
                _=>break,
            },
            _=heartbeat.tick()=>{
                if !alive||q.allowed(&app,&h).await.is_err(){break}
                alive=false;
                Message::Ping(Default::default())
            },
            _=wake.changed()=>{
                tokio::time::sleep(Duration::from_millis(120)).await;
                wake.borrow_and_update();
                Message::Text("refresh-v1".into())
            }
        };
        if !matches!(
            timeout(Duration::from_secs(5), socket.send(frame)).await,
            Ok(Ok(()))
        ) {
            break;
        }
    }
    drop(wake);
    app.live.leave();
}
