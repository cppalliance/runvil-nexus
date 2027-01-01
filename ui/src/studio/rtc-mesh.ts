// Scope: Manage WebRTC mesh peer connections (up to 7 peers) with Perfect Negotiation, face-crop capture, and speaking detection.
// Excludes: Rendering presence tiles belongs to studio/presence-strip and WebSocket framing belongs to studio/studio.

import type { SlotSummary } from "../transport/schemas";
import { createSpeechDebouncer } from "./speech-debounce";

export interface RtcMeshOptions {
  selfId: number;
  iceServers: RTCIceServer[];
  sendSignal: (
    toMember: number,
    kind: "offer" | "answer" | "ice",
    payload: unknown,
  ) => void;
  onRemoteStream: (memberId: number, stream: MediaStream | null) => void;
  onLocalStream: (stream: MediaStream | null) => void;
  onSpeakingChange: (speaking: boolean) => void;
  onDegradedChange: (degraded: boolean) => void;
}

export interface RtcMeshController {
  enableMedia: (wantVideo: boolean, wantAudio: boolean) => Promise<void>;
  setMuted: (muted: boolean) => void;
  setCamOff: (camOff: boolean) => Promise<void>;
  setDeafened: (deafened: boolean) => void;
  syncPeers: (slots: readonly SlotSummary[]) => void;
  handleSignal: (
    fromMember: number,
    kind: "offer" | "answer" | "ice",
    payload: unknown,
  ) => Promise<void>;
  localStream: () => MediaStream | null;
  remoteStream: (memberId: number) => MediaStream | null;
  isDeafened: () => boolean;
  dispose: () => void;
}

interface PeerEntry {
  pc: RTCPeerConnection;
  pendingIce: RTCIceCandidateInit[];
  stream: MediaStream | null;
  makingOffer: boolean;
  ignoreOffer: boolean;
  needsOffer: boolean;
}

export function createRtcMesh(options: RtcMeshOptions): RtcMeshController {
  const peers = new Map<number, PeerEntry>();
  const debouncer = createSpeechDebouncer({ threshold: 0.045, holdMs: 750 });

  let local: MediaStream | null = null;
  let audioCtx: AudioContext | null = null;
  let analyser: AnalyserNode | null = null;
  let rmsTimer = 0;
  let muted = false;
  let camOff = false;
  let deafened = false;
  let lastSpeaking = false;
  let lastDegraded = false;
  let disposed = false;

  const hasRtc = (): boolean => typeof RTCPeerConnection !== "undefined";
  const isPolite = (peerId: number): boolean => options.selfId > peerId;

  function recomputeDegraded(): void {
    let anyDegraded = false;
    for (const { pc } of peers.values()) {
      if (
        pc.iceConnectionState === "disconnected" ||
        pc.iceConnectionState === "failed"
      ) {
        anyDegraded = true;
        break;
      }
    }
    if (anyDegraded !== lastDegraded) {
      lastDegraded = anyDegraded;
      options.onDegradedChange(anyDegraded);
    }
  }

  function startSpeakingMonitor(stream: MediaStream): void {
    stopSpeakingMonitor();
    if (
      typeof AudioContext === "undefined" ||
      stream.getAudioTracks().length === 0
    ) {
      return;
    }
    try {
      audioCtx = new AudioContext();
      const source = audioCtx.createMediaStreamSource(stream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      rmsTimer = window.setInterval(() => {
        if (!analyser || disposed) return;
        if (muted) {
          if (lastSpeaking) {
            lastSpeaking = debouncer.reset();
            options.onSpeakingChange(false);
          }
          return;
        }
        analyser.getFloatTimeDomainData(samples);
        let sum = 0;
        for (const s of samples) sum += s * s;
        const rms = Math.sqrt(sum / samples.length);
        const next = debouncer.sample(rms, Date.now());
        if (next !== lastSpeaking) {
          lastSpeaking = next;
          options.onSpeakingChange(next);
        }
      }, 90);
    } catch {
      /* AudioContext unavailable or suspended until user gesture. */
    }
  }

  function stopSpeakingMonitor(): void {
    if (rmsTimer) {
      clearInterval(rmsTimer);
      rmsTimer = 0;
    }
    analyser = null;
    if (audioCtx) {
      void audioCtx.close().catch(() => {});
      audioCtx = null;
    }
    if (lastSpeaking) {
      lastSpeaking = debouncer.reset();
      options.onSpeakingChange(false);
    }
  }

  function attachLocalTracks(pc: RTCPeerConnection): boolean {
    if (!local) return false;
    const existing = new Set(
      pc
        .getSenders()
        .map((s) => s.track)
        .filter((t): t is MediaStreamTrack => t !== null),
    );
    let added = false;
    for (const track of local.getTracks()) {
      if (!existing.has(track)) {
        pc.addTrack(track, local);
        added = true;
      }
    }
    return added;
  }

  async function sendOffer(memberId: number, entry: PeerEntry): Promise<void> {
    if (disposed) return;
    if (entry.makingOffer || entry.pc.signalingState !== "stable") {
      entry.needsOffer = true;
      return;
    }
    entry.needsOffer = false;
    entry.makingOffer = true;
    try {
      const offer = await entry.pc.createOffer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: true,
      });
      if (entry.pc.signalingState !== "stable" || disposed) {
        entry.needsOffer = true;
        return;
      }
      await entry.pc.setLocalDescription(offer);
      if (entry.pc.localDescription) {
        options.sendSignal(memberId, "offer", entry.pc.localDescription.toJSON());
      }
    } catch {
      /* Peer may have disconnected mid-negotiation. */
    } finally {
      entry.makingOffer = false;
    }
  }

  function ensurePeer(memberId: number): PeerEntry | null {
    if (!hasRtc() || disposed) return null;
    const existing = peers.get(memberId);
    if (existing) return existing;

    const pc = new RTCPeerConnection({ iceServers: options.iceServers });
    const entry: PeerEntry = {
      pc,
      pendingIce: [],
      stream: null,
      makingOffer: false,
      ignoreOffer: false,
      needsOffer: false,
    };
    peers.set(memberId, entry);

    attachLocalTracks(pc);

    pc.onnegotiationneeded = () => {
      void sendOffer(memberId, entry);
    };
    pc.onicecandidate = (event) => {
      if (event.candidate && !disposed) {
        options.sendSignal(memberId, "ice", event.candidate.toJSON());
      }
    };
    pc.ontrack = (event) => {
      // Accumulate audio and video tracks into one persistent MediaStream per peer.
      if (!entry.stream) {
        entry.stream =
          typeof MediaStream !== "undefined"
            ? new MediaStream()
            : (event.streams[0] ?? null);
      }
      if (entry.stream) {
        const tracks =
          event.streams[0]?.getTracks().length
            ? event.streams[0].getTracks()
            : [event.track];
        for (const track of tracks) {
          if (!entry.stream.getTracks().some((t) => t.id === track.id)) {
            entry.stream.addTrack(track);
          }
        }
        options.onRemoteStream(memberId, entry.stream);
      }
    };
    pc.oniceconnectionstatechange = () => recomputeDegraded();
    return entry;
  }

  function closePeer(memberId: number): void {
    const entry = peers.get(memberId);
    if (!entry) return;
    peers.delete(memberId);
    entry.pc.close();
    options.onRemoteStream(memberId, null);
    recomputeDegraded();
  }

  async function renegotiateAll(): Promise<void> {
    for (const [memberId, entry] of peers.entries()) {
      attachLocalTracks(entry.pc);
      // Every peer renegotiates when adding local media; Perfect Negotiation resolves glare.
      await sendOffer(memberId, entry);
    }
  }

  async function enableMedia(
    wantVideo: boolean,
    wantAudio: boolean,
  ): Promise<void> {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      throw new Error("Camera and microphone are unavailable in this browser.");
    }
    if (local) {
      for (const track of local.getTracks()) track.stop();
      local = null;
    }
    // Tight 160x160 face crop at 10 fps keeps 7-peer mesh bandwidth tiny.
    local = await navigator.mediaDevices.getUserMedia({
      video: wantVideo
        ? {
            width: { ideal: 160, max: 240 },
            height: { ideal: 160, max: 240 },
            frameRate: { ideal: 10, max: 12 },
            facingMode: "user",
          }
        : false,
      audio: wantAudio
        ? {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          }
        : false,
    });
    for (const t of local.getAudioTracks()) t.enabled = !muted;
    for (const t of local.getVideoTracks()) t.enabled = !camOff;
    options.onLocalStream(local);
    startSpeakingMonitor(local);
    await renegotiateAll();
  }

  return {
    enableMedia,
    setMuted(nextMuted: boolean): void {
      muted = nextMuted;
      if (local) {
        for (const t of local.getAudioTracks()) t.enabled = !muted;
      }
      if (muted && lastSpeaking) {
        lastSpeaking = debouncer.reset();
        options.onSpeakingChange(false);
      }
    },
    async setCamOff(nextCamOff: boolean): Promise<void> {
      camOff = nextCamOff;
      if (local) {
        for (const t of local.getVideoTracks()) t.enabled = !camOff;
      } else if (!camOff) {
        await enableMedia(true, true);
      }
    },
    setDeafened(nextDeafened: boolean): void {
      deafened = nextDeafened;
    },
    syncPeers(slots: readonly SlotSummary[]): void {
      if (!hasRtc() || disposed) return;
      const connectedOthers = new Set<number>();
      for (const slot of slots) {
        if (
          slot.connected &&
          slot.member_id !== null &&
          slot.member_id !== options.selfId
        ) {
          connectedOthers.add(slot.member_id);
        }
      }
      for (const existingId of [...peers.keys()]) {
        if (!connectedOthers.has(existingId)) closePeer(existingId);
      }
      for (const memberId of connectedOthers) {
        const had = peers.has(memberId);
        const entry = ensurePeer(memberId);
        if (entry && !had && options.selfId < memberId) {
          void sendOffer(memberId, entry);
        }
      }
    },
    async handleSignal(
      fromMember: number,
      kind: "offer" | "answer" | "ice",
      payload: unknown,
    ): Promise<void> {
      if (!hasRtc() || disposed) return;
      const entry = ensurePeer(fromMember);
      if (!entry) return;
      const polite = isPolite(fromMember);
      try {
        if (kind === "offer") {
          const offerCollision =
            entry.makingOffer || entry.pc.signalingState !== "stable";
          entry.ignoreOffer = !polite && offerCollision;
          if (entry.ignoreOffer) return;

          if (offerCollision) {
            await entry.pc.setLocalDescription({ type: "rollback" });
          }
          await entry.pc.setRemoteDescription(
            payload as RTCSessionDescriptionInit,
          );
          for (const ice of entry.pendingIce.splice(0)) {
            await entry.pc.addIceCandidate(ice);
          }
          attachLocalTracks(entry.pc);
          const answer = await entry.pc.createAnswer();
          await entry.pc.setLocalDescription(answer);
          if (entry.pc.localDescription) {
            options.sendSignal(
              fromMember,
              "answer",
              entry.pc.localDescription.toJSON(),
            );
          }
          if (entry.needsOffer) {
            void sendOffer(fromMember, entry);
          }
        } else if (kind === "answer") {
          if (entry.pc.signalingState === "have-local-offer") {
            await entry.pc.setRemoteDescription(
              payload as RTCSessionDescriptionInit,
            );
            for (const ice of entry.pendingIce.splice(0)) {
              await entry.pc.addIceCandidate(ice);
            }
            if (entry.needsOffer) {
              void sendOffer(fromMember, entry);
            }
          }
        } else if (kind === "ice") {
          if (entry.ignoreOffer) return;
          const candidate = payload as RTCIceCandidateInit;
          if (entry.pc.remoteDescription) {
            await entry.pc.addIceCandidate(candidate);
          } else {
            entry.pendingIce.push(candidate);
          }
        }
      } catch {
        /* Ignore stale negotiation frames after peer reconnect. */
      }
    },
    localStream: () => local,
    remoteStream: (memberId: number) => peers.get(memberId)?.stream ?? null,
    isDeafened: () => deafened,
    dispose(): void {
      disposed = true;
      stopSpeakingMonitor();
      for (const id of [...peers.keys()]) closePeer(id);
      if (local) {
        for (const t of local.getTracks()) t.stop();
        local = null;
      }
      options.onLocalStream(null);
    },
  };
}
