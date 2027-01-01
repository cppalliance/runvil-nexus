//! Coalesced per-tab invalidation registry for active browser tabs.

use std::sync::{Arc, Mutex};

use tokio::sync::watch;

struct Tab {
    member: i32,
    edition: Option<i32>,
    wake: watch::Sender<()>,
}

/// Coalesced per-tab presence and refresh hub.
///
/// Sends only invalidation wakes; actual data always flows over authorized HTTP reads.
#[derive(Clone, Default)]
pub struct Presence(Arc<Mutex<Vec<Tab>>>);

impl std::fmt::Debug for Presence {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let count = self.0.lock().map_or(0, |g| g.len());
        f.debug_struct("Presence").field("tabs", &count).finish()
    }
}

impl Presence {
    /// Signals all connected tabs belonging to any member in `ids` to refresh.
    pub fn refresh(&self, ids: &[i32]) {
        let Ok(tabs) = self.0.lock() else {
            return;
        };
        for tab in tabs.iter().filter(|t| ids.contains(&t.member)) {
            let _ = tab.wake.send(());
        }
    }

    /// Returns deduplicated sorted IDs of members currently connected (optionally scoped to `edition`).
    #[must_use]
    pub fn online(&self, edition: Option<i32>) -> Vec<i32> {
        let Ok(tabs) = self.0.lock() else {
            return Vec::new();
        };
        let mut ids: Vec<i32> = tabs
            .iter()
            .filter(|t| edition.is_none() || t.edition == edition)
            .map(|t| t.member)
            .collect();
        ids.sort_unstable();
        ids.dedup();
        ids
    }

    /// Registers one connected tab for `member` (bounded to 12 concurrent tabs per member).
    ///
    /// Returns `None` when the member already has 12 active tabs.
    #[must_use]
    pub fn join(&self, member: i32, edition: Option<i32>) -> Option<watch::Receiver<()>> {
        let mut tabs = self.0.lock().ok()?;
        if tabs.iter().filter(|t| t.member == member).count() >= 12 {
            return None;
        }
        let (wake, rx) = watch::channel(());
        tabs.push(Tab {
            member,
            edition,
            wake,
        });
        for t in tabs.iter() {
            let _ = t.wake.send(());
        }
        Some(rx)
    }

    /// Prunes closed tab subscriptions and notifies remaining tabs that presence changed.
    pub fn leave(&self) {
        let Ok(mut tabs) = self.0.lock() else {
            return;
        };
        tabs.retain(|t| !t.wake.is_closed());
        for t in tabs.iter() {
            let _ = t.wake.send(());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn presence_tracks_tabs_and_caps_per_member() {
        let presence = Presence::default();
        let mut guards = Vec::new();
        for _ in 0..12 {
            guards.push(presence.join(7, Some(3)).unwrap());
        }
        assert!(presence.join(7, Some(3)).is_none());
        assert_eq!(presence.online(Some(3)), vec![7]);
        assert_eq!(presence.online(Some(9)), Vec::<i32>::new());
        drop(guards);
        presence.leave();
        assert_eq!(presence.online(None), Vec::<i32>::new());
    }
}
