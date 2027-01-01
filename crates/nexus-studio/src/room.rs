//! 8-slot fixed room assignment, live presence state, bundle viewer tracking, and bounded WebRTC signaling relay.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use nexus_core::Result;
use nexus_db::db_error;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::PgPool;
use tokio::sync::mpsc;

/// Maximum reserved slots in a Nexus project room (supports up to 7 WebRTC peers per participant).
pub const MAX_ROOM_SLOTS: i16 = 8;

/// Static + live state for one of the 8 fixed room slots.
#[expect(
    clippy::struct_excessive_bools,
    reason = "wire presence flags represent independent audio/video/network states"
)]
#[derive(Debug, Clone, Serialize)]
pub struct SlotSummary {
    /// Fixed slot index (`1..=8`).
    pub slot: i16,
    /// Assigned member ID, or `None` when the seat is open.
    pub member_id: Option<i32>,
    /// Assigned member display name, if occupied.
    pub name: Option<String>,
    /// Optional member avatar URL (`/api/v1/avatars/...` or provider URL).
    pub avatar: Option<String>,
    /// Whether this member currently has an active studio socket connected.
    pub connected: bool,
    /// Whether this member muted their microphone.
    pub muted: bool,
    /// Whether this member turned off their camera (renders solid black tile with name).
    pub cam_off: bool,
    /// Whether this member is currently above the speaking threshold.
    pub speaking: bool,
    /// Whether this member reported degraded connectivity.
    pub degraded: bool,
    /// Bundle ID this member is currently viewing, if any.
    pub viewing_bundle: Option<i32>,
}

/// Snapshot broadcast to connected studio clients whenever room state or viewers change.
#[derive(Debug, Clone, Serialize)]
pub struct RoomSnapshot {
    /// Always 8 ordered slots (`1..=8`).
    pub slots: Vec<SlotSummary>,
}

/// Live mutable flags reported by a connected browser tab.
#[expect(
    clippy::struct_excessive_bools,
    reason = "wire presence flags represent independent audio/video/network states"
)]
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct LivePeerState {
    /// Microphone muted.
    pub muted: bool,
    /// Camera disabled.
    pub cam_off: bool,
    /// Debounced active speaker flag.
    pub speaking: bool,
    /// Degraded network quality indicator.
    pub degraded: bool,
    /// Currently open bundle ID (drives right-to-left viewer avatars in the bundle title bar).
    pub viewing_bundle: Option<i32>,
}

/// Client-to-server signaling message accepted on the studio WebSocket.
#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ClientSignal {
    /// Updates the caller's live audio/video/speaking/viewer flags.
    State {
        /// Microphone muted.
        muted: bool,
        /// Camera disabled.
        cam_off: bool,
        /// Debounced speaking indicator.
        speaking: bool,
        /// Degraded connectivity indicator.
        degraded: bool,
        /// Active bundle ID being viewed, if any.
        viewing_bundle: Option<i32>,
    },
    /// Relays an SDP offer, SDP answer, or ICE candidate directly to `to_member`.
    Rtc {
        /// Target member ID in the room.
        to_member: i32,
        /// Signaling payload kind (`offer`, `answer`, or `ice`).
        kind: String,
        /// Opaque WebRTC SDP or candidate JSON payload.
        payload: Value,
    },
}

/// Server-to-client WebSocket event emitted over a bounded per-peer queue.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ServerSignal {
    /// Full room presence update (slots 1..=8 plus live flags).
    Presence {
        /// Updated 8-slot snapshot.
        slots: Vec<SlotSummary>,
    },
    /// Relayed WebRTC signaling frame from `from_member`.
    Rtc {
        /// Originating member ID.
        from_member: i32,
        /// Signaling payload kind (`offer`, `answer`, or `ice`).
        kind: String,
        /// Opaque WebRTC SDP or candidate JSON payload.
        payload: Value,
    },
    /// Notification that a bundle's revisions, forks, or messages changed.
    BundleChanged {
        /// Affected bundle ID (or `None` when the bundle list itself changed).
        bundle_id: Option<i32>,
    },
}

struct ConnectedPeer {
    conn_id: u64,
    state: LivePeerState,
    tx: mpsc::Sender<ServerSignal>,
}

#[derive(Default)]
struct HubInner {
    next_conn_id: u64,
    peers: HashMap<i32, ConnectedPeer>,
}

/// Bounded in-memory signaling relay and live presence tracker for the 8-slot studio room.
#[derive(Clone, Default)]
pub struct RoomHub(Arc<Mutex<HubInner>>);

impl std::fmt::Debug for RoomHub {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let count = self.0.lock().map_or(0, |g| g.peers.len());
        f.debug_struct("RoomHub")
            .field("connected", &count)
            .finish()
    }
}

impl RoomHub {
    /// Registers a connected studio client for `member_id`, replacing any older tab for that member.
    ///
    /// Returns `(conn_id, receiver)` where `receiver` has a bounded 64-message buffer.
    #[must_use]
    pub fn join(
        &self,
        member_id: i32,
        initial: LivePeerState,
    ) -> (u64, mpsc::Receiver<ServerSignal>) {
        let (tx, rx) = mpsc::channel(64);
        let conn_id = {
            let Ok(mut inner) = self.0.lock() else {
                return (0, rx);
            };
            inner.next_conn_id = inner.next_conn_id.wrapping_add(1);
            let id = inner.next_conn_id;
            inner.peers.insert(
                member_id,
                ConnectedPeer {
                    conn_id: id,
                    state: initial,
                    tx,
                },
            );
            id
        };
        (conn_id, rx)
    }

    /// Removes `member_id` only if `conn_id` matches the active connection (prevents race on quick reconnect).
    pub fn leave(&self, member_id: i32, conn_id: u64) {
        if let Ok(mut inner) = self.0.lock()
            && inner
                .peers
                .get(&member_id)
                .is_some_and(|p| p.conn_id == conn_id)
        {
            inner.peers.remove(&member_id);
        }
    }

    /// Updates the live presence flags for `member_id` if `conn_id` is still active.
    pub fn update_state(&self, member_id: i32, conn_id: u64, state: LivePeerState) {
        if let Ok(mut inner) = self.0.lock()
            && let Some(peer) = inner.peers.get_mut(&member_id)
            && peer.conn_id == conn_id
        {
            peer.state = state;
        }
    }

    /// Returns a snapshot of live states keyed by `member_id`.
    #[must_use]
    pub fn live_states(&self) -> HashMap<i32, LivePeerState> {
        let Ok(inner) = self.0.lock() else {
            return HashMap::new();
        };
        inner
            .peers
            .iter()
            .map(|(&member_id, peer)| (member_id, peer.state))
            .collect()
    }

    /// Returns the IDs of connected members currently viewing `bundle_id`.
    #[must_use]
    pub fn viewers_for_bundle(&self, bundle_id: i32) -> Vec<i32> {
        let Ok(inner) = self.0.lock() else {
            return Vec::new();
        };
        let mut ids: Vec<i32> = inner
            .peers
            .iter()
            .filter_map(|(&member_id, peer)| {
                (peer.state.viewing_bundle == Some(bundle_id)).then_some(member_id)
            })
            .collect();
        ids.sort_unstable();
        ids
    }

    /// Relays a WebRTC signaling frame from `from_member` to `to_member` without holding locks across I/O.
    pub fn relay_rtc(&self, from_member: i32, to_member: i32, kind: String, payload: Value) {
        if from_member == to_member || !matches!(kind.as_str(), "offer" | "answer" | "ice") {
            return;
        }
        let target = {
            let Ok(inner) = self.0.lock() else {
                return;
            };
            inner.peers.get(&to_member).map(|p| p.tx.clone())
        };
        if let Some(tx) = target {
            let _ = tx.try_send(ServerSignal::Rtc {
                from_member,
                kind,
                payload,
            });
        }
    }

    /// Broadcasts an event to every connected studio peer (dropping frames only for lagged queues).
    pub fn broadcast(&self, event: &ServerSignal) {
        let senders: Vec<mpsc::Sender<ServerSignal>> = {
            let Ok(inner) = self.0.lock() else {
                return;
            };
            inner.peers.values().map(|p| p.tx.clone()).collect()
        };
        for tx in senders {
            let _ = tx.try_send(event.clone());
        }
    }
}

/// Ensures an active member holds a reserved slot (`1..=8`), assigning the lowest free seat if available.
///
/// Returns `Ok(Some(slot))` when the member holds a seat, or `Ok(None)` if all 8 seats are already reserved.
///
/// # Errors
/// Returns an internal [`nexus_core::Error`] if the database transaction fails.
pub async fn ensure_slot(pool: &PgPool, member_id: i32) -> Result<Option<i16>> {
    let mut tx = pool.begin().await.map_err(|e| db_error(&e))?;
    nexus_db::lock(&mut tx).await?;

    if let Some(existing) =
        sqlx::query_scalar::<_, i16>("SELECT slot FROM room_slots WHERE member=$1")
            .bind(member_id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(|e| db_error(&e))?
    {
        return Ok(Some(existing));
    }

    // Reclaim any slot whose member was disabled/removed before assigning.
    sqlx::query(
        "UPDATE room_slots r SET member=NULL
         FROM users u WHERE r.member=u.id AND u.status<>'active'",
    )
    .execute(&mut *tx)
    .await
    .map_err(|e| db_error(&e))?;

    let assigned: Option<i16> = sqlx::query_scalar(
        "UPDATE room_slots SET member=$1, assigned=now()
         WHERE slot=(SELECT slot FROM room_slots WHERE member IS NULL ORDER BY slot LIMIT 1)
         RETURNING slot",
    )
    .bind(member_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|e| db_error(&e))?;

    tx.commit().await.map_err(|e| db_error(&e))?;
    Ok(assigned)
}

#[derive(sqlx::FromRow)]
struct SlotRow {
    slot: i16,
    member_id: Option<i32>,
    name: Option<String>,
    avatar: Option<String>,
}

/// Returns all 8 reserved slots merged with live WebSocket connection and media state.
///
/// # Errors
/// Returns an internal [`nexus_core::Error`] if the database query fails.
pub async fn list_slots(pool: &PgPool, hub: &RoomHub) -> Result<Vec<SlotSummary>> {
    let rows: Vec<SlotRow> = sqlx::query_as(
        "SELECT r.slot,
                CASE WHEN u.status='active' THEN r.member ELSE NULL END AS member_id,
                CASE WHEN u.status='active' THEN u.name ELSE NULL END AS name,
                CASE WHEN u.status='active' THEN u.photo ELSE NULL END AS avatar
         FROM room_slots r
         LEFT JOIN profiles u ON u.id=r.member
         ORDER BY r.slot ASC",
    )
    .fetch_all(pool)
    .await
    .map_err(|e| db_error(&e))?;

    let live = hub.live_states();
    let slots = rows
        .into_iter()
        .map(|row| {
            let state = row.member_id.and_then(|id| live.get(&id).copied());
            SlotSummary {
                slot: row.slot,
                member_id: row.member_id,
                name: row.name,
                avatar: row.avatar,
                connected: state.is_some(),
                muted: state.is_some_and(|s| s.muted),
                cam_off: state.is_some_and(|s| s.cam_off),
                speaking: state.is_some_and(|s| s.speaking),
                degraded: state.is_some_and(|s| s.degraded),
                viewing_bundle: state.and_then(|s| s.viewing_bundle),
            }
        })
        .collect();
    Ok(slots)
}

/// Verifies `session_digest` belongs to an active member and ensures they have a room slot.
///
/// # Errors
/// Returns [`nexus_core::Error`] with [`nexus_core::ErrorKind::Forbidden`] when unauthenticated.
pub async fn authorize_studio_member(pool: &PgPool, session_digest: &[u8]) -> Result<(i32, bool)> {
    let (member_id, is_admin) = nexus_db::active_session(pool, session_digest).await?;
    let _ = ensure_slot(pool, member_id).await?;
    Ok((member_id, is_admin))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn room_hub_tracks_peers_viewers_and_relays_rtc() {
        let hub = RoomHub::default();
        let (c1, mut rx1) = hub.join(
            1,
            LivePeerState {
                muted: false,
                cam_off: false,
                speaking: true,
                degraded: false,
                viewing_bundle: Some(42),
            },
        );
        let (c2, mut rx2) = hub.join(
            2,
            LivePeerState {
                viewing_bundle: Some(42),
                ..Default::default()
            },
        );

        assert_eq!(hub.viewers_for_bundle(42), vec![1, 2]);

        hub.relay_rtc(1, 2, "offer".into(), serde_json::json!({"sdp": "v=0"}));
        let msg = rx2.try_recv().unwrap();
        match msg {
            ServerSignal::Rtc {
                from_member,
                kind,
                payload,
            } => {
                assert_eq!(from_member, 1);
                assert_eq!(kind, "offer");
                assert_eq!(payload["sdp"], "v=0");
            }
            _ => panic!("expected Rtc signal"),
        }

        // Self-relay and unknown kinds are ignored.
        hub.relay_rtc(1, 1, "offer".into(), serde_json::json!({}));
        hub.relay_rtc(1, 2, "invalid".into(), serde_json::json!({}));
        assert!(rx1.try_recv().is_err());
        assert!(rx2.try_recv().is_err());

        hub.leave(1, c1);
        assert_eq!(hub.viewers_for_bundle(42), vec![2]);
        hub.leave(2, c2);
        assert_eq!(hub.viewers_for_bundle(42), Vec::<i32>::new());
    }
}
