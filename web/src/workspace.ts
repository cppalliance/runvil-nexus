import { RequestError } from "./api";
import {
  workspaceApi,
  subscribe,
  type Home,
  type Member,
} from "./workspace-api";
import {
  button,
  escapeHtml as esc,
  link,
  route,
  stamp,
  importFile,
  type Ui,
} from "./workspace-ui";
import { edit } from "./draft";
import { conversation } from "./conversation";

export const inWorkspace = (page: string) =>
  /^(?:home|inbox|(?:review|file|inbox)\/[1-9]\d{0,9})$/.test(page);

function dashboard(data: Home, ui: Ui, inbox: boolean) {
  const others = data.people.filter((p) => p.id !== ui.me);
  const roster = (online: boolean) =>
    others
      .filter((p) => p.online === online)
      .map((p) =>
        link(
          route(p.id),
          `${ui.portrait(p.id)}<span>${esc(p.name)}<small>${online ? "Online" : "Offline"}</small></span>`,
          "teammate",
        ),
      )
      .join("");
  const files = data.files
    .map((f) =>
      link(
        "file/" + f.id,
        `<span class="filemark">MD</span><div class="grow"><b>${esc(f.name)}</b><small>${f.versions} snapshot${f.versions === 1 ? "" : "s"} · ${stamp(f.modified)}</small></div><small>Private</small> ›`,
        "entry",
      ),
    )
    .join("");
  const shares = data.shares
    .map((s) =>
      link(
        "review/" + s.id,
        `${ui.portrait(s.owner)}<div class="grow"><b>${esc(data.people.find((p) => p.id === s.owner)?.name)}</b> shared <strong>${esc(s.name)} · v${s.version}</strong><small>${esc(s.note)}</small></div><small>${stamp(s.shared)}</small>`,
        "entry",
      ),
    )
    .join("");
  const threads = data.threads
    .map((t) =>
      link(
        route(t.key),
        `${t.key > 0 ? ui.portrait(t.key) : '<span class="filemark">MD</span>'}<div class="grow"><b>${esc(t.name)}</b><small>${t.key > 0 ? "Direct message" : "Discussion"}${t.muted ? " · Muted" : ""} · ${stamp(t.sent)}</small></div><span class="count">${t.unread || ""}</span>`,
        "entry",
      ),
    )
    .join("");
  return `<div class="dashboard"><section><div class="flex between"><h1>${inbox ? "Inbox" : "My workspace"}</h1>${inbox ? "" : button("new", "+ New file")}</div>
 ${
   inbox
     ? `<div class="panel entries">${threads || "<p>Choose a teammate to start a conversation.</p>"}</div>`
     : `<section class="dropzone"><h2>Drop a Markdown file</h2><p>Open a private draft. Choose who sees it when you’re ready.</p>
 <div class="flex wrap">${button("choose", "Choose file", "primary")}${button("sample", "Try a sample")}</div></section>
 <h2>Recent files</h2><div class="panel entries">${files || "<p>Your private drafts will appear here.</p>"}</div>
 <h2>Shared with me</h2><div class="entries">${shares || "<p>When a teammate shares a snapshot, you’ll find it here.</p>"}</div>`
 }
 </section><aside class="roster"><h2 class="eyebrow">Online · ${others.filter((p) => p.online).length}</h2>${roster(true) || "<small>No teammates online</small>"}<h2 class="eyebrow">Offline</h2>${roster(false)}
 <p>${others.length ? "Choose a teammate to send a private message, even when they’re offline." : "Your teammates will appear here when they join."}</p></aside></div>`;
}

export function workspace(
  page: string,
  me: number,
  avatar: (m: Member) => string,
  notify: Ui["notify"],
  go: Ui["go"],
) {
  const controller = new AbortController(),
    { signal } = controller;
  const root = document.querySelector<HTMLElement>("#workspace");
  const api = workspaceApi(me);
  const [kind, value] = page.split("/"),
    id = Number(value) || 0;
  const key = kind === "review" ? -id : kind === "inbox" ? id : 0;
  let data: Home | undefined,
    draft: Awaited<ReturnType<typeof edit>>,
    chat: Awaited<ReturnType<typeof conversation>>;
  const ui: Ui = {
    me,
    signal,
    go,
    notify,
    members: () => data?.people ?? [],
    portrait: (id) => {
      const p = ui.members().find((m) => m.id === id);
      return p
        ? `<span title="${esc(p.name)}" aria-label="${esc(p.name)}" class="portrait-mini ${p.online ? "online" : ""}">${avatar(p)}</span>`
        : "";
    },
  };
  const status = document.querySelector<HTMLElement>("#live-status")!;
  function connection(online: boolean) {
    status.textContent = online ? "● Connected" : "○ Reconnecting…";
    status.classList.toggle("online", online);
    if (online) draft?.resume();
  }
  function toast(text: string, path: string) {
    notify(text);
    const open = document.createElement("button");
    open.textContent = "Open";
    open.onclick = () => {
      if (!signal.aborted) void go(path).catch((err) => notify(err.message));
    };
    document.querySelector("#notice")!.append(" ", open);
  }
  function alerts(next: Home) {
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
    if (msg)
      toast(
        msg.key > 0 ? "New message from " + msg.name : "New discussion message",
        route(msg.key),
      );
    const share = next.shares.find(
      (s) => !data?.shares.some((old) => old.id === s.id),
    );
    if (share) toast("A teammate shared a snapshot", "review/" + share.id);
  }
  async function upload(file: File) {
    if (!/\.(md|markdown)$/i.test(file.name) || file.size > 1048576)
      throw Error("Choose a Markdown file up to 1 MiB.");
    const text = new TextDecoder("utf-8", { fatal: true }).decode(
      await file.arrayBuffer(),
    );
    if (text.includes("\0")) throw Error("Choose a UTF-8 Markdown file.");
    if (signal.aborted) return;
    if (data?.files.some((f) => f.name === file.name))
      return importFile(ui, api.save, file.name, text);
    const item = await api.save(file.name, text);
    await go("file/" + item.id);
  }
  function drop(target: HTMLElement) {
    const picker = document.createElement("input");
    picker.type = "file";
    picker.accept = ".md,.markdown";
    function files(list: FileList | null) {
      if (list?.length !== 1) return notify("Choose one Markdown file.");
      void upload(list[0]!).catch((err) => notify(err.message));
    }
    picker.onchange = () => files(picker.files);
    target.ondragover = (e) => {
      e.preventDefault();
      target.classList.add("dragging");
    };
    target.ondragleave = () => target.classList.remove("dragging");
    target.ondrop = (e) => {
      e.preventDefault();
      target.classList.remove("dragging");
      files(e.dataTransfer?.files ?? null);
    };
    target.onclick = (e) => {
      const action = (e.target as HTMLElement).closest("button")?.dataset.work;
      if (!action) return;
      e.stopPropagation();
      if (action === "choose") {
        picker.value = "";
        picker.click();
      } else if (action === "new") importFile(ui, api.save, "untitled.md", "");
      else
        importFile(
          ui,
          api.save,
          "migration-plan.md",
          "# Customer ID migration\n\nWe’re moving to a single identifier for the public API.\n\n## Proposed change\n\nRemove the old customer ID in the next release. Use the canonical ID in all new responses.\n\n> Keep the migration reversible until we know which clients still depend on the old field.\n\n## Release checklist\n\n- Update the parser and generated schema.\n- Run compatibility tests against archived payloads.",
        );
    };
  }
  let busy = false,
    again = false,
    rendered = "";
  async function refresh() {
    if (signal.aborted) return;
    if (busy) {
      again = true;
      return;
    }
    busy = true;
    try {
      const next = await api.home();
      if (signal.aborted) return;
      alerts(next);
      data = next;
      document.querySelector("#unread")!.textContent = String(
        next.threads.reduce((count, t) => count + t.unread, 0) || "",
      );
      if (!root) return;
      if (key) {
        chat ??= await conversation(root, key, api, ui);
        await chat?.sync(next);
      } else if (kind === "file") {
        draft ??= await edit(root, id, api, ui);
      } else {
        const html = dashboard(next, ui, kind === "inbox");
        if (rendered !== html) {
          root.innerHTML = rendered = html;
          if (kind === "home") drop(root);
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
          link("home", "Back to Home");
        chat = undefined;
        root.onclick = null;
      } else if (!data && root)
        root.innerHTML = "<p>Could not load workspace. Reconnecting…</p>";
      else if (root)
        notify(err instanceof Error ? err.message : "Reconnecting…");
    } finally {
      busy = false;
      if (again) {
        again = false;
        void refresh();
      }
    }
  }
  void refresh();
  subscribe(
    me,
    kind === "review" ? id : 0,
    () => void refresh(),
    connection,
    signal,
  );
  window.addEventListener(
    "beforeunload",
    (e) => {
      if (chat?.pending()) {
        e.preventDefault();
        e.returnValue = true;
      }
    },
    { signal },
  );
  return {
    dispose: () => controller.abort(),
    async leave() {
      if (chat?.pending() && !confirm("Discard this unsent message?"))
        return false;
      if (draft) await draft.flush();
      return true;
    },
  };
}
