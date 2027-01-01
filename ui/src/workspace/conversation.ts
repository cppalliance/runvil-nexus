// Scope: Render live snapshot review discussions and direct-message threads with quoting and idempotent sends.
// Excludes: Private draft editing belongs to workspace/draft and Home/Inbox summaries belong to workspace/dashboard.

import type { WorkspaceApi } from "../transport/client";
import type { Home, Message, Review } from "../transport/schemas";
import { escapeHtml, formatStamp, queryRequired } from "../shell/dom";
import { navLink, renderMarkdown, workButton } from "./markdown";
import type { WorkspaceUi } from "./modal";

export interface ConversationHandle {
  sync: (home: Home) => Promise<void>;
  reading: () => boolean;
  pending: () => boolean;
}

function renderEditionReader(
  edition: Review,
  author: string,
  me: number,
): string {
  return `<section class="reader"><div class="wbar">${navLink("home", "← Home")}<strong>${escapeHtml(edition.name)}</strong><small>v${edition.version} · ${author} · Read only</small><span class="grow"></span><span class="viewers"></span><span class="newer"></span>
 ${edition.owner === me ? navLink("file/" + String(edition.document), "Edit draft") : ""}${workButton("show", "Discussion")}</div><article class="prose"></article></section>`;
}

export async function mountConversation(
  root: HTMLElement,
  key: number,
  api: WorkspaceApi,
  ui: WorkspaceUi,
): Promise<ConversationHandle | undefined> {
  const edition = key < 0 ? await api.review(-key) : undefined;
  if (ui.signal.aborted) return undefined;

  const memberName = (id: number | null): string =>
    escapeHtml(
      ui.members().find((m) => m.id === id)?.name ?? "Former member",
    );

  root.innerHTML = `<section class="panel conversation ${edition ? "review" : "direct"}">
 ${edition ? renderEditionReader(edition, memberName(edition.owner), ui.me) : '<aside class="contacts"></aside>'}
 <section class="discussion">
 <div class="wbar"><strong>${edition ? "Discussion · v" + String(edition.version) : "Direct message"}</strong><span class="grow"></span>${workButton("mute", "Mute", "")}${edition ? workButton("close", "Close", "") : navLink("inbox", "Inbox")}</div>
 <div class="participants"></div>
 <div class="messages" role="log"></div>
 <div class="compose"><div class="quotation"></div>
 <textarea aria-label="Message" maxlength="4000" rows="3" placeholder="${edition ? "Discuss this snapshot…" : "Message " + memberName(key) + "…"}"></textarea>
 <div class="flex between">${edition ? workButton("quote", "Quote selection") : "<small>Private · delivered to Inbox</small>"}${workButton("send", "Send", "primary")}</div></div>
 </section></section>`;

  const input = queryRequired<HTMLTextAreaElement>("textarea", root);
  const log = queryRequired(".messages", root);
  const rail = queryRequired(".discussion", root);
  let quote = "";
  let operation = "";
  let lastPayload = "";
  let muted = false;
  let seen = 0;
  let latest = 0;
  const messages = new Map<number, Message>();

  const portraitLink = (id: number): string =>
    id === ui.me
      ? ui.portrait(id)
      : navLink("inbox/" + String(id), ui.portrait(id));

  if (edition) {
    queryRequired(".prose", root).innerHTML = renderMarkdown(edition.body);
    if (matchMedia("(max-width:890px)").matches) {
      rail.hidden = true;
      queryRequired(".conversation", root).classList.add("collapsed");
    }
  }

  function paint(older = false): void {
    const rows = [...messages.values()].sort((a, b) => a.id - b.id);
    const height = log.scrollHeight;
    const follow = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
    log.innerHTML =
      (rows.length >= 50 ? workButton("older", "Load earlier messages", "") : "") +
        rows
          .map(
            (m) =>
              `<div class="message">${m.sender ? portraitLink(m.sender) : ""}<div><b>${m.sender === ui.me ? "You" : memberName(m.sender)}</b> <time>${formatStamp(m.sent)}</time>
 ${m.quote ? `<blockquote>${escapeHtml(m.quote)}</blockquote>` : ""}<p>${escapeHtml(m.body)}</p></div></div>`,
          )
          .join("") || (rows.length ? "" : "<p>Start the conversation.</p>");
    if (older) log.scrollTop += log.scrollHeight - height;
    else if (follow || !height) log.scrollTop = log.scrollHeight;
  }

  function markSeen(): void {
    if (
      document.hidden ||
      rail.hidden ||
      seen >= latest ||
      log.scrollHeight - log.scrollTop - log.clientHeight > 60
    ) {
      return;
    }
    seen = latest;
    void api.seen(key, latest).catch(() => {
      seen = 0;
    });
  }

  log.onscroll = markSeen;
  document.addEventListener("visibilitychange", markSeen, {
    signal: ui.signal,
  });

  async function sync(home: Home): Promise<void> {
    const summary = home.threads.find((t) => t.key === key);
    muted = Boolean(summary?.muted);
    queryRequired('[data-work="mute"]', root).textContent = muted
      ? "Unmute"
      : "Mute";
    if (edition) {
      const newer = home.shares.find(
        (s) => s.document === edition.document && s.version > edition.version,
      );
      queryRequired(".newer", root).innerHTML = newer
        ? navLink("review/" + String(newer.id), "Open v" + String(newer.version))
        : "";
    } else {
      queryRequired(".contacts", root).innerHTML = home.people
        .filter((m) => m.id !== ui.me)
        .map((m) =>
          navLink(
            "inbox/" + String(m.id),
            ui.portrait(m.id) + escapeHtml(m.name),
            key === m.id ? "selected" : "",
          ),
        )
        .join("");
    }
    const data = await api.thread(key);
    if (ui.signal.aborted) return;
    if (edition) {
      queryRequired(".viewers", root).innerHTML = data.viewers
        .filter((id) => id !== ui.me)
        .map(portraitLink)
        .join("");
      queryRequired(".participants", root).innerHTML =
        "Visible to " + data.members.map(memberName).join(", ");
    } else {
      queryRequired(".participants", root).innerHTML =
        portraitLink(key) +
        " " +
        memberName(key) +
        (ui.members().find((m) => m.id === key)?.online
          ? " · Online"
          : " · Offline");
    }
    const newest = data.messages[0]?.id ?? 0;
    if (newest !== latest || !log.childElementCount) {
      if (
        latest &&
        data.messages.length === 50 &&
        !data.messages.some((m) => m.id === latest)
      ) {
        messages.clear();
      }
      for (const m of data.messages) messages.set(m.id, m);
      const first = !latest;
      latest = newest;
      paint();
      if (first) log.scrollTop = log.scrollHeight;
    }
    markSeen();
  }

  async function act(action: string): Promise<void> {
    if (action === "older") {
      const data = await api.thread(key, Math.min(...messages.keys()));
      for (const m of data.messages) messages.set(m.id, m);
      paint(true);
      if (data.messages.length < 50) {
        queryRequired('[data-work="older"]', root).hidden = true;
      }
    }
    if (action === "mute") {
      await api.mute(key, !muted);
      muted = !muted;
      queryRequired('[data-work="mute"]', root).textContent = muted
        ? "Unmute"
        : "Mute";
    }
    if (action === "close" || action === "show") {
      rail.hidden = action === "close";
      queryRequired(".conversation", root).classList.toggle(
        "collapsed",
        rail.hidden,
      );
      if (!rail.hidden) {
        log.scrollTop = log.scrollHeight;
        markSeen();
      }
    }
    if (action === "quote" || action === "clear") {
      const sel = getSelection();
      const prose = queryRequired(".prose", root);
      quote =
        action === "quote" &&
        sel &&
        prose.contains(sel.anchorNode) &&
        prose.contains(sel.focusNode)
          ? sel.toString().trim().slice(0, 500)
          : "";
      if (action === "quote" && !quote) {
        throw new Error("Select text in the snapshot first.");
      }
      queryRequired(".quotation", root).innerHTML = quote
        ? `<blockquote>${escapeHtml(quote)}</blockquote>${workButton("clear", "Remove quote", "")}`
        : "";
      input.focus();
    }
    if (action === "send") {
      const body = input.value.trim();
      if (!body) throw new Error("Enter a message.");
      const payload = JSON.stringify([body, quote]);
      if (lastPayload !== payload) {
        lastPayload = payload;
        operation = crypto.randomUUID();
      }
      input.readOnly = true;
      try {
        await api.send(key, body, quote, operation);
        lastPayload = "";
        quote = "";
        input.value = "";
        queryRequired(".quotation", root).replaceChildren();
        log.scrollTop = log.scrollHeight;
      } finally {
        input.readOnly = false;
        input.focus();
      }
    }
  }

  input.onkeydown = (event) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      queryRequired('[data-work="send"]', root).click();
    }
  };
  root.onclick = (event) => {
    const btn = (event.target as HTMLElement).closest("button");
    const action = btn?.dataset.work;
    if (!btn || !action) return;
    event.stopPropagation();
    btn.disabled = true;
    void act(action)
      .catch((err: unknown) =>
        ui.notify(err instanceof Error ? err.message : "Action failed."),
      )
      .finally(() => {
        btn.disabled = false;
      });
  };

  return {
    sync,
    reading: () => !rail.hidden && !document.hidden,
    pending: () => Boolean(input.value),
  };
}
