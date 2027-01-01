//! WebSocket live invalidation upgrade handler with origin checks and bounded heartbeats.

use std::time::Duration;

use axum::{
    extract::{
        Query, State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    http::{HeaderMap, header},
    response::Response,
};
use nexus_core::Error;
use serde::Deserialize;
use tokio::time::{interval, timeout};

use crate::AppState;
use crate::cookies::session_digest;
use crate::http_error::ApiResult;

#[derive(Deserialize, Clone, Copy)]
pub(crate) struct WatchQuery {
    member: i32,
    edition: Option<i32>,
}

pub(crate) async fn connect(
    State(app): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<WatchQuery>,
    ws: WebSocketUpgrade,
) -> ApiResult<Response> {
    if headers.get(header::ORIGIN).and_then(|s| s.to_str().ok()) != Some(app.origin.as_str()) {
        return Err(Error::denied("Request origin rejected.").into());
    }
    let sid = session_digest(&app, &headers);
    nexus_workspace::authorize_watch(&app.pool, &sid, q.member, q.edition).await?;
    Ok(ws
        .max_frame_size(256)
        .max_message_size(256)
        .on_upgrade(move |socket| run(socket, app, q, sid)))
}

async fn run(mut socket: WebSocket, app: AppState, q: WatchQuery, sid: Vec<u8>) {
    let Some(mut wake) = app.live.join(q.member, q.edition) else {
        return;
    };
    let mut heartbeat = interval(Duration::from_secs(20));
    let mut alive = true;
    loop {
        let frame = tokio::select! {
            msg = socket.recv() => match msg {
                Some(Ok(Message::Pong(_))) => {
                    alive = true;
                    continue;
                }
                _ => break,
            },
            _ = heartbeat.tick() => {
                if !alive || nexus_workspace::authorize_watch(&app.pool, &sid, q.member, q.edition).await.is_err() {
                    break;
                }
                alive = false;
                Message::Ping(axum::body::Bytes::new())
            }
            _ = wake.changed() => {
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
