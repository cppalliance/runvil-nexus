import type { WorkspaceApi, Home, Message, Review } from "./workspace-api";
import {
  button,
  link,
  markdown,
  escapeHtml as esc,
  stamp,
  type Ui,
} from "./workspace-ui";

export async function conversation(
  root: HTMLElement,
  key: number,
  api: WorkspaceApi,
  ui: Ui,
) {
  const edition = key < 0 ? await api.review(-key) : undefined;
  if (ui.signal.aborted) return;
  const name = (id: number | null) =>
    esc(ui.members().find((m) => m.id === id)?.name ?? "Former member");
  root.innerHTML = `<section class="panel conversation ${edition ? "review" : "direct"}">
 ${edition ? reader(edition, name(edition.owner), ui.me) : '<aside class="contacts"></aside>'}
 <section class="discussion">
 <div class="wbar"><strong>${edition ? "Discussion · v" + edition.version : "Direct message"}</strong><span class="grow"></span>${button("mute", "Mute", "")}${edition ? button("close", "Close", "") : link("inbox", "Inbox")}</div>
 <div class="participants"></div>
 <div class="messages" role="log"></div>
 <div class="compose"><div class="quotation"></div>
 <textarea aria-label="Message" maxlength="4000" rows="3" placeholder="${edition ? "Discuss this snapshot…" : "Message " + name(key) + "…"}"></textarea>
 <div class="flex between">${edition ? button("quote", "Quote selection") : "<small>Private · delivered to Inbox</small>"}${button("send", "Send", "primary")}</div></div>
 </section></section>`;
  const find = (s: string) => root.querySelector<HTMLElement>(s)!;
  const input = root.querySelector("textarea")!,
    log = find(".messages"),
    rail = find(".discussion");
  let quote = "",
    operation = "",
    last = "",
    muted = false,
    seen = 0,
    latest = 0;
  const messages = new Map<number, Message>();
  const portrait = (id: number) =>
    id === ui.me ? ui.portrait(id) : link("inbox/" + id, ui.portrait(id));
  if (edition) {
    find(".prose").innerHTML = markdown(edition.body);
    if (matchMedia("(max-width:890px)").matches) {
      rail.hidden = true;
      find(".conversation").classList.add("collapsed");
    }
  }
  function paint(older = false) {
    const rows = [...messages.values()].sort((a, b) => a.id - b.id);
    const height = log.scrollHeight,
      follow = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
    log.innerHTML =
      (rows.length >= 50 ? button("older", "Load earlier messages", "") : "") +
        rows
          .map(
            (
              m,
            ) => `<div class="message">${m.sender ? portrait(m.sender) : ""}<div><b>${m.sender === ui.me ? "You" : name(m.sender)}</b> <time>${stamp(m.sent)}</time>
 ${m.quote ? `<blockquote>${esc(m.quote)}</blockquote>` : ""}<p>${esc(m.body)}</p></div></div>`,
          )
          .join("") || (rows.length ? "" : "<p>Start the conversation.</p>");
    if (older) log.scrollTop += log.scrollHeight - height;
    else if (follow || !height) log.scrollTop = log.scrollHeight;
  }
  function mark() {
    if (
      document.hidden ||
      rail.hidden ||
      seen >= latest ||
      log.scrollHeight - log.scrollTop - log.clientHeight > 60
    )
      return;
    seen = latest;
    void api.seen(key, latest).catch(() => (seen = 0));
  }
  log.onscroll = mark;
  document.addEventListener("visibilitychange", mark, { signal: ui.signal });
  async function sync(home: Home) {
    const summary = home.threads.find((t) => t.key === key);
    muted = !!summary?.muted;
    find('[data-work="mute"]').textContent = muted ? "Unmute" : "Mute";
    if (edition) {
      const newer = home.shares.find(
        (s) => s.document === edition.document && s.version > edition.version,
      );
      find(".newer").innerHTML = newer
        ? link("review/" + newer.id, "Open v" + newer.version)
        : "";
    } else
      find(".contacts").innerHTML = home.people
        .filter((m) => m.id !== ui.me)
        .map((m) =>
          link(
            "inbox/" + m.id,
            ui.portrait(m.id) + esc(m.name),
            key === m.id ? "selected" : "",
          ),
        )
        .join("");
    const data = await api.thread(key);
    if (ui.signal.aborted) return;
    if (edition) {
      find(".viewers").innerHTML = data.viewers
        .filter((id) => id !== ui.me)
        .map(portrait)
        .join("");
      find(".participants").innerHTML =
        "Visible to " + data.members.map(name).join(", ");
    } else
      find(".participants").innerHTML =
        portrait(key) +
        " " +
        name(key) +
        (ui.members().find((m) => m.id === key)?.online
          ? " · Online"
          : " · Offline");
    const newest = data.messages[0]?.id ?? 0;
    if (newest !== latest || !log.childElementCount) {
      if (
        latest &&
        data.messages.length === 50 &&
        !data.messages.some((m) => m.id === latest)
      )
        messages.clear();
      for (const m of data.messages) messages.set(m.id, m);
      const first = !latest;
      latest = newest;
      paint();
      if (first) log.scrollTop = log.scrollHeight;
    }
    mark();
  }
  async function act(a: string) {
    if (a === "older") {
      const data = await api.thread(key, Math.min(...messages.keys()));
      for (const m of data.messages) messages.set(m.id, m);
      paint(true);
      if (data.messages.length < 50) find('[data-work="older"]').hidden = true;
    }
    if (a === "mute") {
      await api.mute(key, !muted);
      muted = !muted;
      find('[data-work="mute"]').textContent = muted ? "Unmute" : "Mute";
    }
    if (a === "close" || a === "show") {
      rail.hidden = a === "close";
      find(".conversation").classList.toggle("collapsed", rail.hidden);
      if (!rail.hidden) {
        log.scrollTop = log.scrollHeight;
        mark();
      }
    }
    if (a === "quote" || a === "clear") {
      const sel = getSelection();
      quote =
        a === "quote" &&
        sel &&
        find(".prose").contains(sel.anchorNode) &&
        find(".prose").contains(sel.focusNode)
          ? sel.toString().trim().slice(0, 500)
          : "";
      if (a === "quote" && !quote)
        throw Error("Select text in the snapshot first.");
      find(".quotation").innerHTML = quote
        ? `<blockquote>${esc(quote)}</blockquote>${button("clear", "Remove quote", "")}`
        : "";
      input.focus();
    }
    if (a === "send") {
      const body = input.value.trim();
      if (!body) throw Error("Enter a message.");
      const payload = JSON.stringify([body, quote]);
      if (last !== payload) {
        last = payload;
        operation = crypto.randomUUID();
      }
      input.readOnly = true;
      try {
        await api.send(key, body, quote, operation);
        last = "";
        quote = "";
        input.value = "";
        find(".quotation").replaceChildren();
        log.scrollTop = log.scrollHeight;
      } finally {
        input.readOnly = false;
        input.focus();
      }
    }
  }
  input.onkeydown = (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey))
      find('[data-work="send"]').click();
  };
  root.onclick = (e) => {
    const btn = (e.target as HTMLElement).closest("button");
    if (!btn?.dataset.work) return;
    e.stopPropagation();
    btn.disabled = true;
    void act(btn.dataset.work)
      .catch((err) => ui.notify(err.message))
      .finally(() => (btn.disabled = false));
  };
  return {
    sync,
    reading: () => !rail.hidden && !document.hidden,
    pending: () => !!input.value,
  };
}

function reader(e: Review, author: string, me: number) {
  return `<section class="reader"><div class="wbar">${link("home", "← Home")}<strong>${esc(e.name)}</strong><small>v${e.version} · ${author} · Read only</small><span class="grow"></span><span class="viewers"></span><span class="newer"></span>
 ${e.owner === me ? link("file/" + e.document, "Edit draft") : ""}${button("show", "Discussion")}</div><article class="prose"></article></section>`;
}
