// Scope: Coordinate the Studio workspace (8-slot WebRTC presence strip, shared bundles sidebar, timeline, and assistant).
// Excludes: Top-level app routing belongs to app.ts and legacy single-file drafts belong to workspace/workspace.

import * as v from "valibot";
import { studioApi } from "../transport/client";
import {
  serverSignalSchema,
  type BundleDetail,
  type BundleSummary,
  type SlotSummary,
  type TimelineNode,
} from "../transport/schemas";
import { escapeHtml } from "../shell/dom";
import { renderAssistantPane } from "./assistant-pane";
import { mountBundleDropzone, renderBundleView } from "./bundle-view";
import { applyStripFit, renderPresenceStrip } from "./presence-strip";
import { createRtcMesh, type RtcMeshController } from "./rtc-mesh";

export interface StudioController {
  dispose: () => void;
  leave: () => Promise<boolean>;
}

export function mountStudio(
  root: HTMLElement,
  selfId: number,
  isAdmin: boolean,
  initialBundleId: number | null,
  notify: (text: string) => void,
): StudioController {
  const abort = new AbortController();
  const { signal } = abort;

  let axis: "horizontal" | "vertical" = "horizontal";
  let selfMuted = false;
  let selfCamOff = true;
  let selfDeafened = false;
  let selfSpeaking = false;
  let selfDegraded = false;
  let mediaActive = false;

  let slots: SlotSummary[] = [];
  let bundles: BundleSummary[] = [];
  let activeBundleId: number | null = initialBundleId;
  let detail: BundleDetail | null = null;
  let selectedNodeId = "";
  let activeFile = "";
  let viewMode: "doc" | "diff" = "doc";
  let logOpen = true;
  let showNewBundle = false;
  const draftMessage = { text: "" };

  let ws: WebSocket | undefined;
  let retryTimer = 0;
  let retryMs = 500;
  let rtc: RtcMeshController | undefined;

  root.innerHTML = `<div class="st-shell" id="st-shell">
    <section class="st-strip-shell" id="st-strip-shell" aria-label="Ambient room presence">
      <div class="st-strip" id="st-strip"></div>
    </section>
    <div class="st-web-shell">
      <aside class="st-sidebar" aria-label="Shared bundles">
        <div class="st-pane-head"><span>Bundles</span><span id="st-bundle-count">0 shared</span></div>
        <button type="button" class="primary st-new-btn" id="st-new-bundle">+ New bundle</button>
        <div class="st-bundle-list" id="st-bundle-list"></div>
      </aside>
      <section class="st-center" id="st-center"></section>
      <aside class="st-assistant" id="st-assistant" aria-label="Bundle assistant"></aside>
    </div>
  </div>`;

  const shellEl = root.querySelector<HTMLElement>("#st-shell");
  const stripShellEl = root.querySelector<HTMLElement>("#st-strip-shell");
  const stripEl = root.querySelector<HTMLElement>("#st-strip");
  const bundleListEl = root.querySelector<HTMLElement>("#st-bundle-list");
  const bundleCountEl = root.querySelector<HTMLElement>("#st-bundle-count");
  const centerEl = root.querySelector<HTMLElement>("#st-center");
  const assistantEl = root.querySelector<HTMLElement>("#st-assistant");
  const newBundleBtn = root.querySelector<HTMLButtonElement>("#st-new-bundle");

  function sendWs(payload: unknown): void {
    if (ws && ws.readyState === 1 && typeof ws.send === "function") {
      ws.send(JSON.stringify(payload));
    }
  }

  function pushMyState(): void {
    sendWs({
      type: "state",
      muted: selfMuted,
      cam_off: selfCamOff,
      speaking: selfSpeaking,
      degraded: selfDegraded,
      viewing_bundle: showNewBundle ? null : activeBundleId,
    });
  }

  function paintStrip(): void {
    if (!stripEl || !stripShellEl || !shellEl) return;
    shellEl.classList.toggle("st-shell-vertical", axis === "vertical");
    stripShellEl.classList.toggle("st-vertical", axis === "vertical");
    renderPresenceStrip(
      stripEl,
      {
        selfId,
        slots,
        axis,
        selfMuted,
        selfCamOff,
        selfDeafened,
        mediaActive,
        getStream: (memberId) =>
          memberId === selfId
            ? (rtc?.localStream() ?? null)
            : (rtc?.remoteStream(memberId) ?? null),
      },
      {
        onToggleMic: () => {
          selfMuted = !selfMuted;
          rtc?.setMuted(selfMuted);
          if (selfMuted) selfSpeaking = false;
          pushMyState();
          paintStrip();
        },
        onToggleCam: () => {
          void (async () => {
            if (!mediaActive) {
              try {
                selfCamOff = false;
                await rtc?.enableMedia(true, true);
                mediaActive = true;
              } catch (err) {
                selfCamOff = true;
                notify(
                  err instanceof Error
                    ? err.message
                    : "Camera permission denied.",
                );
              }
            } else {
              selfCamOff = !selfCamOff;
              await rtc?.setCamOff(selfCamOff);
            }
            pushMyState();
            paintStrip();
          })();
        },
        onToggleDeafen: () => {
          selfDeafened = !selfDeafened;
          rtc?.setDeafened(selfDeafened);
          paintStrip();
        },
        onToggleAxis: () => {
          axis = axis === "horizontal" ? "vertical" : "horizontal";
          paintStrip();
        },
      },
    );
    applyStripFit(stripShellEl, stripEl, axis);
  }

  function paintBundleList(): void {
    if (!bundleListEl || !bundleCountEl) return;
    bundleCountEl.textContent = `${bundles.length} shared`;
    bundleListEl.replaceChildren();
    if (bundles.length === 0) {
      bundleListEl.innerHTML =
        '<p class="st-list-empty">No shared bundles yet.</p>';
      return;
    }
    for (const b of bundles) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className =
        !showNewBundle && b.id === activeBundleId
          ? "st-bundle-card st-bundle-card-active"
          : "st-bundle-card";
      btn.innerHTML = `<strong>${escapeHtml(b.name)}</strong><small>${b.file_count} file${b.file_count === 1 ? "" : "s"}${b.open_patches ? ` · ${b.open_patches} fork${b.open_patches === 1 ? "" : "s"}` : ""} · r${b.head_seq}</small>`;
      btn.onclick = () => {
        showNewBundle = false;
        void openBundle(b.id);
      };
      bundleListEl.append(btn);
    }
  }

  function paintAssistant(): void {
    if (!assistantEl) return;
    renderAssistantPane(
      assistantEl,
      showNewBundle ? null : detail,
      showNewBundle ? undefined : selectedNodeId || undefined,
      {
        onSendDiscussion: async (body, contextRef) => {
          if (!detail) return;
          await studioApi.postMessage(detail.id, body, contextRef);
          await refreshActiveBundle(detail.id);
        },
        onAskModel: async (prompt, contextRef) => {
          if (!detail) return;
          try {
            await studioApi.askAssistant(detail.id, prompt, contextRef);
            await refreshActiveBundle(detail.id);
          } catch (err) {
            notify(err instanceof Error ? err.message : "Assistant call failed.");
          }
        },
      },
      draftMessage,
    );
  }

  function paintCenter(): void {
    if (!centerEl) return;
    if (showNewBundle || !detail) {
      mountBundleDropzone(
        centerEl,
        {
          onNotify: notify,
          onPublish: async (name, files) => {
            const created = await studioApi.createBundle({ name, files });
            showNewBundle = false;
            await refreshBundles();
            await openBundle(created.id);
            notify(`Published "${name}" as r1.`);
          },
        },
        signal,
      );
      paintAssistant();
      return;
    }

    renderBundleView(
      centerEl,
      {
        detail,
        selfId,
        isAdmin,
        selectedNodeId,
        activeFile,
        viewMode,
        logOpen,
      },
      {
        onSelectFile: (path) => {
          activeFile = path;
          paintCenter();
        },
        onSelectMode: (mode) => {
          viewMode = mode;
          paintCenter();
        },
        onToggleLog: () => {
          logOpen = !logOpen;
          paintCenter();
        },
        onSelectNode: (node: TimelineNode) => {
          selectedNodeId = node.node_id;
          activeFile = node.primary_file || activeFile;
          if (node.kind === "patch") viewMode = "diff";
          paintCenter();
          paintAssistant();
        },
        onAskAssistant: (node: TimelineNode) => {
          const prompt = `Review ${node.author_name}'s ${node.kind} ${node.node_id} ("${node.title}") and flag any compatibility risks or conflicts.`;
          if (detail?.inference_configured) {
            void studioApi
              .askAssistant(detail.id, prompt, node.node_id)
              .then(() => refreshActiveBundle(detail!.id))
              .catch((err: unknown) =>
                notify(err instanceof Error ? err.message : "Assistant failed."),
              );
          } else {
            draftMessage.text = prompt;
            paintAssistant();
            assistantEl?.querySelector<HTMLTextAreaElement>("textarea")?.focus();
          }
        },
        onApplyPatch: async (patchDbId) => {
          if (!detail) return;
          const res = await studioApi.applyPatch(detail.id, patchDbId);
          selectedNodeId = res.node_id;
          viewMode = "doc";
          await refreshBundles();
          await refreshActiveBundle(detail.id);
          notify(`Applied patch as ${res.node_id}.`);
        },
        onRollback: async (revDbId) => {
          if (!detail) return;
          const res = await studioApi.rollbackRevision(detail.id, revDbId);
          selectedNodeId = res.node_id;
          viewMode = "doc";
          await refreshBundles();
          await refreshActiveBundle(detail.id);
          notify(`Rolled back as ${res.node_id}.`);
        },
        onSubmitPatch: async (payload) => {
          if (!detail) return;
          const res = await studioApi.submitPatch(detail.id, payload);
          selectedNodeId = res.node_id;
          viewMode = "diff";
          await refreshBundles();
          await refreshActiveBundle(detail.id);
          notify(`Submitted forked patch ${res.node_id}.`);
        },
      },
      signal,
    );
    paintAssistant();
  }

  async function refreshBundles(): Promise<void> {
    bundles = await studioApi.listBundles();
    if (signal.aborted) return;
    paintBundleList();
  }

  async function refreshActiveBundle(id: number): Promise<void> {
    const next = await studioApi.getBundle(id);
    if (signal.aborted || activeBundleId !== id) return;
    detail = next;
    if (!next.timeline.some((n) => n.node_id === selectedNodeId)) {
      const head =
        next.timeline.find((n) => n.kind === "commit" && n.status === "head") ??
        next.timeline[0];
      selectedNodeId = head?.node_id ?? "";
      activeFile = head?.files[0]?.path ?? "";
    }
    paintCenter();
  }

  async function openBundle(id: number): Promise<void> {
    activeBundleId = id;
    selectedNodeId = "";
    activeFile = "";
    viewMode = "doc";
    history.replaceState({}, "", "/bundle/" + String(id));
    paintBundleList();
    pushMyState();
    await refreshActiveBundle(id);
  }

  if (newBundleBtn) {
    newBundleBtn.onclick = () => {
      showNewBundle = true;
      history.replaceState({}, "", "/");
      paintBundleList();
      pushMyState();
      paintCenter();
    };
  }

  function connectSignal(): void {
    if (signal.aborted || typeof WebSocket === "undefined") return;
    const url = new URL("/api/v1/studio/signal", location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    ws = new WebSocket(url);
    ws.onopen = () => {
      retryMs = 500;
      pushMyState();
    };
    ws.onmessage = (event) => {
      if (typeof event.data !== "string") return;
      try {
        const parsed = v.safeParse(serverSignalSchema, JSON.parse(event.data));
        if (!parsed.success) return;
        const msg = parsed.output;
        if (msg.type === "presence") {
          slots = msg.slots;
          rtc?.syncPeers(slots);
          paintStrip();
          if (activeBundleId && !showNewBundle && detail) {
            void refreshActiveBundle(activeBundleId);
          }
        } else if (msg.type === "rtc") {
          void rtc?.handleSignal(msg.from_member, msg.kind, msg.payload);
        } else if (msg.type === "bundle_changed") {
          void refreshBundles();
          if (
            activeBundleId &&
            (!msg.bundle_id || msg.bundle_id === activeBundleId)
          ) {
            void refreshActiveBundle(activeBundleId);
          }
        }
      } catch {
        /* Ignore malformed frames. */
      }
    };
    ws.onclose = () => {
      if (signal.aborted) return;
      retryTimer = window.setTimeout(
        connectSignal,
        retryMs + Math.random() * 400,
      );
      retryMs = Math.min(20_000, retryMs * 2);
    };
  }

  window.addEventListener(
    "resize",
    () => {
      if (stripShellEl && stripEl) applyStripFit(stripShellEl, stripEl, axis);
    },
    { signal },
  );

  // Initial bootstrap: load room slots + ICE config, initialize WebRTC mesh, connect signaling, load bundles.
  void (async () => {
    try {
      const [roomInfo, bundleList] = await Promise.all([
        studioApi.room(),
        studioApi.listBundles(),
      ]);
      if (signal.aborted) return;
      slots = roomInfo.slots;
      bundles = bundleList;

      rtc = createRtcMesh({
        selfId,
        iceServers: roomInfo.ice_servers,
        sendSignal: (toMember, kind, payload) => {
          sendWs({ type: "rtc", to_member: toMember, kind, payload });
        },
        onLocalStream: () => paintStrip(),
        onRemoteStream: () => paintStrip(),
        onSpeakingChange: (speaking) => {
          selfSpeaking = speaking;
          pushMyState();
        },
        onDegradedChange: (degraded) => {
          selfDegraded = degraded;
          pushMyState();
        },
      });

      paintStrip();
      paintBundleList();
      connectSignal();

      const targetId =
        activeBundleId ??
        (bundles[0]?.id ?? null);
      if (targetId !== null) {
        showNewBundle = false;
        await openBundle(targetId);
      } else {
        showNewBundle = true;
        paintCenter();
      }
    } catch (err) {
      if (!signal.aborted) {
        notify(
          err instanceof Error ? err.message : "Could not load Nexus Studio.",
        );
      }
    }
  })();

  return {
    dispose(): void {
      abort.abort();
      clearTimeout(retryTimer);
      ws?.close();
      rtc?.dispose();
    },
    async leave(): Promise<boolean> {
      return true;
    },
  };
}
