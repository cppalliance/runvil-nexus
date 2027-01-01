import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const entry = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../src/studio/rtc-mesh.ts",
);
const built = await esbuild.build({
  entryPoints: [entry],
  bundle: true,
  write: false,
  format: "esm",
  target: "es2022",
});
const { createRtcMesh } = await import(
  "data:text/javascript;base64," +
    Buffer.from(built.outputFiles[0].text).toString("base64")
);

class FakeMediaStream {
  #tracks;
  constructor(tracks = []) {
    this.#tracks = [...tracks];
  }
  getTracks() {
    return [...this.#tracks];
  }
  getAudioTracks() {
    return this.#tracks.filter((t) => t.kind === "audio");
  }
  getVideoTracks() {
    return this.#tracks.filter((t) => t.kind === "video");
  }
  addTrack(t) {
    this.#tracks.push(t);
  }
}

class FakeRTCPeerConnection {
  signalingState = "stable";
  iceConnectionState = "connected";
  localDescription = null;
  remoteDescription = null;
  onicecandidate = null;
  ontrack = null;
  onnegotiationneeded = null;
  oniceconnectionstatechange = null;
  #senders = [];

  getSenders() {
    return this.#senders;
  }
  addTrack(track) {
    this.#senders.push({ track });
  }
  async createOffer() {
    return {
      type: "offer",
      sdp: JSON.stringify(this.#senders.map((s) => s.track)),
      toJSON() {
        return { type: this.type, sdp: this.sdp };
      },
    };
  }
  async createAnswer() {
    return {
      type: "answer",
      sdp: JSON.stringify(this.#senders.map((s) => s.track)),
      toJSON() {
        return { type: this.type, sdp: this.sdp };
      },
    };
  }
  async setLocalDescription(desc) {
    if (desc.type === "rollback") {
      this.signalingState = "stable";
      this.localDescription = null;
      return;
    }
    this.localDescription = {
      ...desc,
      toJSON: () => ({ type: desc.type, sdp: desc.sdp }),
    };
    this.signalingState = desc.type === "offer" ? "have-local-offer" : "stable";
  }
  async setRemoteDescription(desc) {
    this.remoteDescription = desc;
    this.signalingState =
      desc.type === "offer" ? "have-remote-offer" : "stable";
    const remoteTracks = JSON.parse(desc.sdp || "[]");
    for (const track of remoteTracks) {
      this.ontrack?.({ track, streams: [] });
    }
  }
  async addIceCandidate() {}
  close() {}
}

describe("WebRTC mesh two-way negotiation", () => {
  it("renegotiates when the higher-ID peer turns on camera and mic after connecting", async () => {
    const prevPc = globalThis.RTCPeerConnection;
    const prevMs = globalThis.MediaStream;
    const prevNav = globalThis.navigator;

    globalThis.RTCPeerConnection = FakeRTCPeerConnection;
    globalThis.MediaStream = FakeMediaStream;

    const slots = [
      {
        slot: 1,
        member_id: 1,
        name: "Vinnie",
        avatar: null,
        connected: true,
        muted: false,
        cam_off: false,
        speaking: false,
        degraded: false,
        viewing_bundle: null,
      },
      {
        slot: 2,
        member_id: 2,
        name: "Teammate",
        avatar: null,
        connected: true,
        muted: false,
        cam_off: false,
        speaking: false,
        degraded: false,
        viewing_bundle: null,
      },
    ];

    const queue = [];
    const seenBy1 = new Map();
    const seenBy2 = new Map();

    const mesh1 = createRtcMesh({
      selfId: 1,
      iceServers: [],
      sendSignal: (to, kind, payload) => queue.push({ from: 1, to, kind, payload }),
      onRemoteStream: (id, s) => seenBy1.set(id, s),
      onLocalStream: () => {},
      onSpeakingChange: () => {},
      onDegradedChange: () => {},
    });

    const mesh2 = createRtcMesh({
      selfId: 2,
      iceServers: [],
      sendSignal: (to, kind, payload) => queue.push({ from: 2, to, kind, payload }),
      onRemoteStream: (id, s) => seenBy2.set(id, s),
      onLocalStream: () => {},
      onSpeakingChange: () => {},
      onDegradedChange: () => {},
    });

    async function drainSignals() {
      for (let round = 0; round < 20; round++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (queue.length === 0) break;
        while (queue.length > 0) {
          const msg = queue.shift();
          if (msg.to === 1) await mesh1.handleSignal(msg.from, msg.kind, msg.payload);
          else await mesh2.handleSignal(msg.from, msg.kind, msg.payload);
        }
      }
    }

    try {
      // Both join room; Vinnie (id 1) starts initial connection.
      mesh1.syncPeers(slots);
      mesh2.syncPeers(slots);
      await drainSignals();

      // Vinnie (lower ID) enables camera + mic first.
      Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: {
          mediaDevices: {
            getUserMedia: async () =>
              new FakeMediaStream([
                { id: "v1", kind: "video", readyState: "live", enabled: true, stop() {} },
                { id: "a1", kind: "audio", readyState: "live", enabled: true, stop() {} },
              ]),
          },
        },
      });
      await mesh1.enableMedia(true, true);
      await drainSignals();
      assert.equal(seenBy2.get(1)?.getVideoTracks().length, 1);
      assert.equal(seenBy2.get(1)?.getAudioTracks().length, 1);

      // Teammate (higher ID = 2) enables camera + mic later -> MUST reach Vinnie (id 1)!
      Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: {
          mediaDevices: {
            getUserMedia: async () =>
              new FakeMediaStream([
                { id: "v2", kind: "video", readyState: "live", enabled: true, stop() {} },
                { id: "a2", kind: "audio", readyState: "live", enabled: true, stop() {} },
              ]),
          },
        },
      });
      await mesh2.enableMedia(true, true);
      await drainSignals();

      assert.equal(seenBy1.get(2)?.getVideoTracks().length, 1);
      assert.equal(seenBy1.get(2)?.getAudioTracks().length, 1);
    } finally {
      mesh1.dispose();
      mesh2.dispose();
      globalThis.RTCPeerConnection = prevPc;
      globalThis.MediaStream = prevMs;
      Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: prevNav,
      });
    }
  });
});
