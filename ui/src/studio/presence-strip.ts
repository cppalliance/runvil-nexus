// Scope: Render and incrementally update the locked compact 1:1 8-slot presence strip without resetting active media elements.
// Excludes: WebRTC session negotiation belongs to studio/rtc-mesh and shared bundles belong to studio/bundle-view.

import type { SlotSummary } from "../transport/schemas";
import { escapeHtml } from "../shell/dom";

const TOTAL_TILES = 9; // 1 control tile + 8 reserved member slots
const MAX_TILE_PX = 80;
const MIN_TILE_PX = 34;
const HIDE_LABEL_BELOW = 58;
const STRIP_GAP = 5;
const STRIP_PAD = 5;

export interface StripRenderState {
  selfId: number;
  slots: readonly SlotSummary[];
  axis: "horizontal" | "vertical";
  selfMuted: boolean;
  selfCamOff: boolean;
  selfDeafened: boolean;
  mediaActive: boolean;
  getStream: (memberId: number) => MediaStream | null;
}

export interface StripHandlers {
  onToggleMic: () => void;
  onToggleCam: () => void;
  onToggleDeafen: () => void;
  onToggleAxis: () => void;
}

function stateIcon(slot: SlotSummary): string {
  if (slot.muted) {
    return `<svg class="st-muted" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z"/>
      <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
      <line x1="4" y1="4" x2="20" y2="20"/>
    </svg>`;
  }
  if (slot.speaking) {
    return `<svg class="st-speaking" viewBox="0 0 24 24" aria-hidden="true">
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/>
      <path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>
      <path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>
    </svg>`;
  }
  return "";
}

function initialsOf(name: string): string {
  return name
    .trim()
    .split(/\s+/u)
    .slice(0, 2)
    .map((part) => Array.from(part)[0] ?? "")
    .join("")
    .toUpperCase();
}

export function applyStripFit(
  shell: HTMLElement,
  strip: HTMLElement,
  axis: "horizontal" | "vertical",
): void {
  const host = shell.parentElement;
  const available =
    axis === "horizontal"
      ? (host?.clientWidth ?? 900) - 12
      : Math.max(360, (host?.clientHeight ?? 760) - 12);
  const inner = available - STRIP_PAD * 2 - STRIP_GAP * (TOTAL_TILES - 1);
  const size = Math.max(
    MIN_TILE_PX,
    Math.min(MAX_TILE_PX, Math.floor(inner / TOTAL_TILES)),
  );
  strip.style.setProperty("--st-tile", String(size) + "px");
  strip.classList.toggle("st-compact-labels", size < HIDE_LABEL_BELOW);
  strip.classList.toggle("st-micro-ctrl", size < 54);
}

function updateControlTile(
  ctrl: HTMLElement,
  state: StripRenderState,
  handlers: StripHandlers,
): void {
  const camActive = state.mediaActive && !state.selfCamOff;
  ctrl.innerHTML = `
    <button type="button" class="st-ctrl-btn ${state.selfMuted ? "st-off" : ""}" data-st="mic" title="${state.selfMuted ? "Unmute microphone" : "Mute microphone"}" aria-label="${state.selfMuted ? "Unmute microphone" : "Mute microphone"}">
      ${
        state.selfMuted
          ? `<svg viewBox="0 0 24 24"><path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="4" y1="4" x2="20" y2="20"/></svg>`
          : `<svg viewBox="0 0 24 24"><path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="22"/></svg>`
      }
    </button>
    <button type="button" class="st-ctrl-btn ${camActive ? "st-on" : "st-off"}" data-st="cam" title="${camActive ? "Turn camera off" : "Join with camera and mic"}" aria-label="${camActive ? "Turn camera off" : "Join with camera and mic"}">
      ${
        camActive
          ? `<svg viewBox="0 0 24 24"><rect x="2" y="6" width="14" height="12" rx="2"/><path d="m22 8-6 4 6 4V8Z"/></svg>`
          : `<svg viewBox="0 0 24 24"><path d="M16 16v1a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2"/><path d="m23 7-7 5 7 5V7Z"/><line x1="2" y1="2" x2="22" y2="22"/></svg>`
      }
    </button>
    <button type="button" class="st-ctrl-btn ${state.selfDeafened ? "st-off" : ""}" data-st="audio" title="${state.selfDeafened ? "Unmute room audio" : "Deafen room audio"}" aria-label="${state.selfDeafened ? "Unmute room audio" : "Deafen room audio"}">
      ${
        state.selfDeafened
          ? `<svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`
          : `<svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`
      }
    </button>
    <button type="button" class="st-ctrl-btn" data-st="axis" title="Switch to ${state.axis === "horizontal" ? "vertical" : "horizontal"}" aria-label="Toggle horizontal or vertical strip">
      ${
        state.axis === "horizontal"
          ? `<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="18" rx="1.5"/></svg>`
          : `<svg viewBox="0 0 24 24"><rect x="3" y="9" width="18" height="6" rx="1.5"/></svg>`
      }
    </button>
  `;
  ctrl.querySelector<HTMLButtonElement>('[data-st="mic"]')?.addEventListener(
    "click",
    handlers.onToggleMic,
  );
  ctrl.querySelector<HTMLButtonElement>('[data-st="cam"]')?.addEventListener(
    "click",
    handlers.onToggleCam,
  );
  ctrl.querySelector<HTMLButtonElement>('[data-st="audio"]')?.addEventListener(
    "click",
    handlers.onToggleDeafen,
  );
  ctrl.querySelector<HTMLButtonElement>('[data-st="axis"]')?.addEventListener(
    "click",
    handlers.onToggleAxis,
  );
}

function syncTile(
  tile: HTMLElement,
  slot: SlotSummary,
  state: StripRenderState,
): void {
  if (slot.member_id === null || !slot.name) {
    tile.className = "st-tile st-empty";
    tile.setAttribute("aria-label", "Open room slot");
    if (tile.childElementCount > 0) tile.replaceChildren();
    tile.dataset.feedMode = "empty";
    return;
  }

  if (!slot.connected) {
    tile.className = "st-tile st-gone";
    tile.setAttribute("aria-label", `${slot.name}, disconnected`);
    if (tile.dataset.feedMode !== "gone" || tile.dataset.member !== String(slot.member_id)) {
      tile.innerHTML = `<div class="st-meta"><span class="st-name">${escapeHtml(slot.name)}</span></div>`;
      tile.dataset.feedMode = "gone";
      tile.dataset.member = String(slot.member_id);
    }
    return;
  }

  const isSelf = slot.member_id === state.selfId;
  const stream = state.getStream(slot.member_id);
  const hasVideo =
    stream !== null &&
    !slot.cam_off &&
    stream.getVideoTracks().some((t) => t.readyState === "live" && t.enabled);

  tile.className = "st-tile st-live";
  if (slot.speaking) tile.classList.add("st-is-speaking");
  if (slot.degraded) tile.classList.add("st-lag");
  if (slot.cam_off && !hasVideo) tile.classList.add("st-cam-off");
  tile.setAttribute(
    "aria-label",
    `${slot.name}${slot.speaking ? ", speaking" : ""}${slot.muted ? ", muted" : ""}`,
  );

  // Ensure persistent structure: .st-feed, optional .st-lag-overlay, .st-meta
  let feed = tile.querySelector<HTMLElement>(":scope > .st-feed");
  let meta = tile.querySelector<HTMLElement>(":scope > .st-meta");
  if (!feed || !meta) {
    tile.replaceChildren();
    feed = document.createElement("div");
    feed.className = "st-feed";
    meta = document.createElement("div");
    meta.className = "st-meta";
    tile.append(feed, meta);
  }

  const desiredMode = hasVideo
    ? `video:${slot.member_id}`
    : `static:${slot.member_id}:${slot.cam_off ? "off" : (slot.avatar ?? "init")}:${stream ? "audio" : "none"}`;

  if (hasVideo && stream) {
    const existingVideo = feed.querySelector<HTMLVideoElement>("video");
    if (existingVideo && existingVideo.srcObject === stream) {
      existingVideo.muted = isSelf || state.selfDeafened;
    } else {
      const video = document.createElement("video");
      video.autoplay = true;
      video.playsInline = true;
      video.muted = isSelf || state.selfDeafened;
      video.srcObject = stream;
      if (isSelf) video.className = "st-mirror";
      feed.replaceChildren(video);
      void video.play?.().catch(() => {});
    }
  } else {
    const existingAudio = feed.querySelector<HTMLAudioElement>("audio");
    if (tile.dataset.feedMode === desiredMode && existingAudio && existingAudio.srcObject === stream) {
      existingAudio.muted = state.selfDeafened;
    } else {
      feed.replaceChildren();
      if (stream && !isSelf) {
        const audio = document.createElement("audio");
        audio.autoplay = true;
        audio.muted = state.selfDeafened;
        audio.srcObject = stream;
        feed.append(audio);
        void audio.play?.().catch(() => {});
      }
      if (!slot.cam_off && slot.avatar) {
        const img = document.createElement("img");
        img.src = slot.avatar;
        img.alt = "";
        img.referrerPolicy = "no-referrer";
        img.width = 80;
        img.height = 80;
        feed.append(img);
      } else if (!slot.cam_off) {
        const fallback = document.createElement("span");
        fallback.className = "st-initials";
        fallback.textContent = initialsOf(slot.name);
        feed.append(fallback);
      }
    }
  }
  tile.dataset.feedMode = desiredMode;
  tile.dataset.member = String(slot.member_id);

  // Sync degraded signal overlay without disturbing .st-feed.
  const existingLag = tile.querySelector<HTMLElement>(":scope > .st-lag-overlay");
  if (slot.degraded && !existingLag) {
    const lag = document.createElement("div");
    lag.className = "st-lag-overlay";
    lag.setAttribute("aria-hidden", "true");
    lag.innerHTML = `<svg viewBox="0 0 24 24">
      <path d="M5 12.55a11 11 0 0 1 5.17-2.39"/>
      <path d="M1.42 9a16 16 0 0 1 4.7-2.88"/>
      <path d="M10.71 5.05A16 16 0 0 1 22.58 9"/>
      <path d="M16.72 11.06A10.94 10.94 0 0 1 19 12.55"/>
      <path d="M8.53 16.11a6 6 0 0 1 6.95 0"/>
      <line x1="12" y1="20" x2="12.01" y2="20"/>
      <line x1="2" y1="2" x2="22" y2="22"/>
    </svg>`;
    tile.insertBefore(lag, meta);
  } else if (!slot.degraded && existingLag) {
    existingLag.remove();
  }

  meta.innerHTML = `<span class="st-name">${escapeHtml(slot.name)}</span><span class="st-state">${stateIcon(slot)}</span>`;
}

export function renderPresenceStrip(
  container: HTMLElement,
  state: StripRenderState,
  handlers: StripHandlers,
): void {
  container.classList.add("st-strip");
  container.classList.toggle("st-vertical", state.axis === "vertical");

  let ctrl = container.querySelector<HTMLElement>(":scope > .st-ctrl-tile");
  if (!ctrl) {
    ctrl = document.createElement("div");
    ctrl.className = "st-ctrl-tile";
    ctrl.setAttribute("aria-label", "Room controls");
    container.prepend(ctrl);
  }
  updateControlTile(ctrl, state, handlers);

  for (let slotNum = 1; slotNum <= 8; slotNum++) {
    const slot = state.slots.find((s) => s.slot === slotNum) ?? {
      slot: slotNum,
      member_id: null,
      name: null,
      avatar: null,
      connected: false,
      muted: false,
      cam_off: false,
      speaking: false,
      degraded: false,
      viewing_bundle: null,
    };
    let tile = container.querySelector<HTMLElement>(
      `:scope > .st-tile[data-slot="${slotNum}"]`,
    );
    if (!tile) {
      tile = document.createElement("div");
      tile.className = "st-tile";
      tile.dataset.slot = String(slotNum);
      container.append(tile);
    }
    syncTile(tile, slot, state);
  }
}
