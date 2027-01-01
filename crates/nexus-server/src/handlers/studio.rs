//! Studio HTTP and WebSocket signaling handlers for the 8-slot room, shared bundles, and web inference.

use std::time::Duration;

use axum::{
    Json,
    extract::{
        Path, State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    http::{HeaderMap, header},
    response::{IntoResponse, Response},
};
use nexus_core::Error;
use nexus_studio::{
    AskInput, ClientSignal, CreateBundleInput, InferenceSettingsInput, LivePeerState,
    PostMessageInput, ServerSignal, SubmitPatchInput,
};
use serde_json::{Value, json};
use tokio::time::{interval, timeout};

use crate::AppState;
use crate::cookies::session_digest;
use crate::http_error::ApiResult;

pub(crate) async fn room(
    State(app): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let sid = session_digest(&app, &headers);
    let _ = nexus_studio::authorize_studio_member(&app.pool, &sid).await?;
    let slots = nexus_studio::list_slots(&app.pool, &app.room).await?;
    Ok(Json(json!({
        "slots": slots,
        "ice_servers": app.ice_servers,
    })))
}

pub(crate) async fn list_bundles(
    State(app): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let sid = session_digest(&app, &headers);
    Ok(Json(nexus_studio::list_bundles(&app.pool, &sid).await?))
}

pub(crate) async fn create_bundle(
    State(app): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<CreateBundleInput>,
) -> ApiResult<Json<Value>> {
    let sid = session_digest(&app, &headers);
    let created = nexus_studio::create_bundle(&app.pool, &app.room, &sid, input).await?;
    Ok(Json(created))
}

pub(crate) async fn get_bundle(
    State(app): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<i32>,
) -> ApiResult<Json<Value>> {
    let sid = session_digest(&app, &headers);
    let detail = nexus_studio::get_bundle(&app.pool, &app.room, &sid, id).await?;
    Ok(Json(detail))
}

pub(crate) async fn submit_patch(
    State(app): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<i32>,
    Json(input): Json<SubmitPatchInput>,
) -> ApiResult<Json<Value>> {
    let sid = session_digest(&app, &headers);
    let created = nexus_studio::submit_patch(&app.pool, &app.room, &sid, id, input).await?;
    Ok(Json(created))
}

pub(crate) async fn apply_patch(
    State(app): State<AppState>,
    headers: HeaderMap,
    Path((bundle_id, patch_id)): Path<(i32, i32)>,
) -> ApiResult<Json<Value>> {
    let sid = session_digest(&app, &headers);
    let applied =
        nexus_studio::apply_patch(&app.pool, &app.room, &sid, bundle_id, patch_id).await?;
    Ok(Json(applied))
}

pub(crate) async fn rollback_revision(
    State(app): State<AppState>,
    headers: HeaderMap,
    Path((bundle_id, rev_id)): Path<(i32, i32)>,
) -> ApiResult<Json<Value>> {
    let sid = session_digest(&app, &headers);
    let rolled =
        nexus_studio::rollback_revision(&app.pool, &app.room, &sid, bundle_id, rev_id).await?;
    Ok(Json(rolled))
}

pub(crate) async fn export_patch(
    State(app): State<AppState>,
    headers: HeaderMap,
    Path((bundle_id, node_id)): Path<(i32, String)>,
) -> ApiResult<Response> {
    let sid = session_digest(&app, &headers);
    let patch = nexus_studio::export_patch(&app.pool, &sid, bundle_id, &node_id).await?;
    let safe_name: String = node_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    let disposition = format!("attachment; filename=\"bundle-{bundle_id}-{safe_name}.patch\"");
    Ok((
        [
            (header::CONTENT_TYPE, "text/plain; charset=utf-8".to_owned()),
            (header::CONTENT_DISPOSITION, disposition),
        ],
        patch,
    )
        .into_response())
}

pub(crate) async fn post_message(
    State(app): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<i32>,
    Json(input): Json<PostMessageInput>,
) -> ApiResult<Json<Value>> {
    let sid = session_digest(&app, &headers);
    let reply = nexus_studio::post_message(&app.pool, &app.room, &sid, id, input).await?;
    Ok(Json(reply))
}

pub(crate) async fn ask_assistant(
    State(app): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<i32>,
    Json(input): Json<AskInput>,
) -> ApiResult<Json<Value>> {
    let sid = session_digest(&app, &headers);
    let reply =
        nexus_studio::ask_assistant(&app.pool, &app.room, &app.key, &sid, app.local, id, input)
            .await?;
    Ok(Json(reply))
}

pub(crate) async fn get_inference(
    State(app): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let sid = session_digest(&app, &headers);
    let data = nexus_studio::get_inference_settings(&app.pool, &app.key, &sid).await?;
    Ok(Json(data))
}

pub(crate) async fn save_inference(
    State(app): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<Option<InferenceSettingsInput>>,
) -> ApiResult<()> {
    let sid = session_digest(&app, &headers);
    nexus_studio::configure_inference(&app.pool, &app.key, &sid, app.local, input).await?;
    Ok(())
}

pub(crate) async fn signal(
    State(app): State<AppState>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> ApiResult<Response> {
    if headers.get(header::ORIGIN).and_then(|s| s.to_str().ok()) != Some(app.origin.as_str()) {
        return Err(Error::denied("Request origin rejected.").into());
    }
    let sid = session_digest(&app, &headers);
    let (member_id, _) = nexus_studio::authorize_studio_member(&app.pool, &sid).await?;
    Ok(ws
        .max_frame_size(64 * 1024)
        .max_message_size(64 * 1024)
        .on_upgrade(move |socket| run_signal(socket, app, member_id, sid)))
}

async fn broadcast_presence(app: &AppState) {
    if let Ok(slots) = nexus_studio::list_slots(&app.pool, &app.room).await {
        app.room.broadcast(&ServerSignal::Presence { slots });
    }
}

async fn send_signal(socket: &mut WebSocket, event: &ServerSignal) -> bool {
    let Ok(text) = serde_json::to_string(event) else {
        return true;
    };
    matches!(
        timeout(
            Duration::from_secs(5),
            socket.send(Message::Text(text.into()))
        )
        .await,
        Ok(Ok(()))
    )
}

async fn run_signal(mut socket: WebSocket, app: AppState, member_id: i32, sid: Vec<u8>) {
    let (conn_id, mut rx) = app.room.join(member_id, LivePeerState::default());
    broadcast_presence(&app).await;

    let mut heartbeat = interval(Duration::from_secs(20));
    let mut alive = true;
    loop {
        tokio::select! {
            incoming = socket.recv() => {
                match incoming {
                    Some(Ok(Message::Pong(_))) => {
                        alive = true;
                    }
                    Some(Ok(Message::Text(raw))) => {
                        if let Ok(parsed) = serde_json::from_str::<ClientSignal>(&raw) {
                            match parsed {
                                ClientSignal::State {
                                    muted,
                                    cam_off,
                                    speaking,
                                    degraded,
                                    viewing_bundle,
                                } => {
                                    app.room.update_state(
                                        member_id,
                                        conn_id,
                                        LivePeerState {
                                            muted,
                                            cam_off,
                                            speaking,
                                            degraded,
                                            viewing_bundle,
                                        },
                                    );
                                    broadcast_presence(&app).await;
                                }
                                ClientSignal::Rtc {
                                    to_member,
                                    kind,
                                    payload,
                                } => {
                                    app.room.relay_rtc(member_id, to_member, kind, payload);
                                }
                            }
                        }
                    }
                    _ => break,
                }
            }
            outbound = rx.recv() => {
                let Some(event) = outbound else {
                    break;
                };
                if !send_signal(&mut socket, &event).await {
                    break;
                }
            }
            _ = heartbeat.tick() => {
                if !alive || nexus_db::active_session(&app.pool, &sid).await.is_err() {
                    break;
                }
                alive = false;
                if !matches!(
                    timeout(Duration::from_secs(5), socket.send(Message::Ping(axum::body::Bytes::new()))).await,
                    Ok(Ok(()))
                ) {
                    break;
                }
            }
        }
    }

    app.room.leave(member_id, conn_id);
    broadcast_presence(&app).await;
}
