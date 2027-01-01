//! 8-slot real-time presence room, WebRTC mesh signaling, multi-file shared bundles, timeline forks, and bundle assistant.
//!
//! ## Invariants
//! - Tier 2 (feature): depends only on `nexus-core` and Tier 1 services (`nexus-crypto`, `nexus-db`, `nexus-inference`).
//! - Contains no HTTP transport or `axum` types; WebSocket frames are modeled as typed JSON events over bounded channels.
//! - Reserves fixed slots 1..=8 in PostgreSQL and persists every bundle revision and forked patch immutably.

mod assistant;
mod bundles;
mod room;

pub use crate::assistant::{
    AskInput, InferenceSettingsInput, PostMessageInput, ask_assistant, configure_inference,
    get_inference_settings, post_message,
};
pub use crate::bundles::{
    CreateBundleInput, SubmitPatchInput, apply_patch, create_bundle, export_patch, get_bundle,
    list_bundles, rollback_revision, submit_patch,
};
pub use crate::room::{
    ClientSignal, LivePeerState, MAX_ROOM_SLOTS, RoomHub, RoomSnapshot, ServerSignal, SlotSummary,
    authorize_studio_member, ensure_slot, list_slots,
};
