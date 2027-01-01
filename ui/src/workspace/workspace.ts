// Scope: Coordinate active workspace routes (home, inbox, file drafts, snapshot reviews) and live refresh wakes.
// Excludes: Draft editing belongs to workspace/draft, discussions to workspace/conversation, and HTTP/WS to transport.

import { createWorkspaceApi, RequestError } from "../transport/client";
import { subscribeLive } from "../transport/live";
import type { Home, Member } from "../transport/schemas";
import { escapeHtml } from "../shell/dom";
import type { AutosaveController } from "./autosave";
import { mountConversation, type ConversationHandle } from "./conversation";
import { bindHomeDropzone, renderDashboard } from "./dashboard";
import { mountDraftStudio } from "./draft";
import { navLink, threadRoute } from "./markdown";
import type { WorkspaceUi } from "./modal";

export interface WorkspaceController {
  dispose: () => void;
  leave: () => Promise<boolean>;
}

export function isWorkspaceRoute(page: string): boolean {
  return /^(?:home|inbox|(?:review|file|inbox)\/[1-9]\d{0,9})$/.test(page);
}

export function mountWorkspace(
  page: string,
  me: number,
  renderAvatar: (member: Member) => string,
  notify: WorkspaceUi["notify"],
  go: WorkspaceUi["go"],
): WorkspaceController {
  const controller = new AbortController();
  const { signal } = controller;
  const root = document.querySelector<HTMLElement>("#workspace");
  const api = createWorkspaceApi(me);
  const [kind, rawId] = page.split("/");
  const id = Number(rawId) || 0;
  const key = kind === "review" ? -id : kind === "inbox" ? id : 0;

  let data: Home | undefined;
  let draft: AutosaveController | undefined;
  let chat: ConversationHandle | undefined;

  const ui: WorkspaceUi = {
    me,
    signal,
    go,
    notify,
    members: () => data?.people ?? [],
    portrait: (memberId) => {
      const person = ui.members().find((m) => m.id === memberId);
      return person
        ? `<span title="${escapeHtml(person.name)}" aria-label="${escapeHtml(person.name)}" class="portrait-mini ${person.online ? "online" : ""}">${renderAvatar(person)}</span>`
        : "";
    },
  };

  const statusEl = document.querySelector<HTMLElement>("#live-status");
  function onConnection(online: boolean): void {
    if (statusEl) {
      statusEl.textContent = online ? "● Connected" : "○ Reconnecting…";
      statusEl.classList.toggle("online", online);
    }
    if (online) draft?.resume();
  }

  function showActionToast(text: string, path: string): void {
    notify(text);
    const open = document.createElement("button");
    open.type = "button";
    open.textContent = "Open";
    open.onclick = () => {
      if (!signal.aborted) {
        void go(path).catch((err: unknown) =>
          notify(err instanceof Error ? err.message : "Navigation failed."),
        );
      }
    };
    document.querySelector("#notice")?.append(" ", open);
  }

  function dispatchAlerts(next: Home): void {
    if (!data) return;
    const msg = next.threads.find(
      (t) =>
        t.unread >
          (data?.threads.find((old) => old.key === t.key)?.unread ?? 0) &&
        !t.muted &&
        (!chat?.reading() || t.key !== key) &&
        t.latest !==
          (data?.threads.find((old) => old.key === t.key)?.latest ?? 0),
    );
    if (msg) {
      showActionToast(
        msg.key > 0 ? "New message from " + msg.name : "New discussion message",
        threadRoute(msg.key),
      );
    }
    const share = next.shares.find(
      (s) => !data?.shares.some((old) => old.id === s.id),
    );
    if (share) {
      showActionToast("A teammate shared a snapshot", "review/" + String(share.id));
    }
  }

  let busy = false;
  let queued = false;
  let rendered = "";

  async function refresh(): Promise<void> {
    if (signal.aborted) return;
    if (busy) {
      queued = true;
      return;
    }
    busy = true;
    try {
      const next = await api.home();
      if (signal.aborted) return;
      dispatchAlerts(next);
      data = next;
      const unreadEl = document.querySelector("#unread");
      if (unreadEl) {
        unreadEl.textContent = String(
          next.threads.reduce((count, t) => count + t.unread, 0) || "",
        );
      }
      if (!root) return;
      if (key) {
        chat ??= await mountConversation(root, key, api, ui);
        await chat?.sync(next);
      } else if (kind === "file") {
        draft ??= await mountDraftStudio(root, id, api, ui);
      } else {
        const html = renderDashboard(next, ui, kind === "inbox");
        if (rendered !== html) {
          root.innerHTML = rendered = html;
          if (kind === "home") {
            bindHomeDropzone(root, ui, api, () => data?.files ?? []);
          }
        }
      }
    } catch (err) {
      if (signal.aborted) return;
      if (
        err instanceof RequestError &&
        (err.status === 404 || err.status === 403) &&
        root &&
        !draft
      ) {
        root.innerHTML =
          "<p>This item is unavailable or no longer shared.</p>" +
          navLink("home", "Back to Home");
        chat = undefined;
        root.onclick = null;
      } else if (!data && root) {
        root.innerHTML = "<p>Could not load workspace. Reconnecting…</p>";
      } else if (root) {
        notify(err instanceof Error ? err.message : "Reconnecting…");
      }
    } finally {
      busy = false;
      if (queued) {
        queued = false;
        void refresh();
      }
    }
  }

  void refresh();
  subscribeLive(
    me,
    kind === "review" ? id : 0,
    () => void refresh(),
    onConnection,
    signal,
  );

  window.addEventListener(
    "beforeunload",
    (event) => {
      if (chat?.pending()) {
        event.preventDefault();
        event.returnValue = true;
      }
    },
    { signal },
  );

  return {
    dispose: () => controller.abort(),
    async leave(): Promise<boolean> {
      if (chat?.pending() && !confirm("Discard this unsent message?")) {
        return false;
      }
      if (draft) await draft.flush();
      return true;
    },
  };
}
