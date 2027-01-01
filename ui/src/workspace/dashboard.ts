// Scope: Render the Home and Inbox dashboards and bind Markdown file drag-and-drop creation controls.
// Excludes: Editing drafts belongs to workspace/draft and messaging belongs to workspace/conversation.

import type { Home } from "../transport/schemas";
import type { WorkspaceApi } from "../transport/client";
import { escapeHtml, formatStamp } from "../shell/dom";
import { navLink, threadRoute, workButton } from "./markdown";
import { promptImportFile, type WorkspaceUi } from "./modal";

const SAMPLE_MIGRATION_PLAN =
  "# Customer ID migration\n\nWe’re moving to a single identifier for the public API.\n\n## Proposed change\n\nRemove the old customer ID in the next release. Use the canonical ID in all new responses.\n\n> Keep the migration reversible until we know which clients still depend on the old field.\n\n## Release checklist\n\n- Update the parser and generated schema.\n- Run compatibility tests against archived payloads.";

export function renderDashboard(
  data: Home,
  ui: WorkspaceUi,
  isInbox: boolean,
): string {
  const others = data.people.filter((p) => p.id !== ui.me);
  const roster = (online: boolean): string =>
    others
      .filter((p) => p.online === online)
      .map((p) =>
        navLink(
          threadRoute(p.id),
          `${ui.portrait(p.id)}<span>${escapeHtml(p.name)}<small>${online ? "Online" : "Offline"}</small></span>`,
          "teammate",
        ),
      )
      .join("");
  const files = data.files
    .map((f) =>
      navLink(
        "file/" + String(f.id),
        `<span class="filemark">MD</span><div class="grow"><b>${escapeHtml(f.name)}</b><small>${f.versions} snapshot${f.versions === 1 ? "" : "s"} · ${formatStamp(f.modified)}</small></div><small>Private</small> ›`,
        "entry",
      ),
    )
    .join("");
  const shares = data.shares
    .map((s) =>
      navLink(
        "review/" + String(s.id),
        `${ui.portrait(s.owner)}<div class="grow"><b>${escapeHtml(data.people.find((p) => p.id === s.owner)?.name)}</b> shared <strong>${escapeHtml(s.name)} · v${s.version}</strong><small>${escapeHtml(s.note)}</small></div><small>${formatStamp(s.shared)}</small>`,
        "entry",
      ),
    )
    .join("");
  const threads = data.threads
    .map((t) =>
      navLink(
        threadRoute(t.key),
        `${t.key > 0 ? ui.portrait(t.key) : '<span class="filemark">MD</span>'}<div class="grow"><b>${escapeHtml(t.name)}</b><small>${t.key > 0 ? "Direct message" : "Discussion"}${t.muted ? " · Muted" : ""} · ${formatStamp(t.sent)}</small></div><span class="count">${t.unread || ""}</span>`,
        "entry",
      ),
    )
    .join("");

  return `<div class="dashboard"><section><div class="flex between"><h1>${isInbox ? "Inbox" : "My workspace"}</h1>${isInbox ? "" : workButton("new", "+ New file")}</div>
 ${
   isInbox
     ? `<div class="panel entries">${threads || "<p>Choose a teammate to start a conversation.</p>"}</div>`
     : `<section class="dropzone"><h2>Drop a Markdown file</h2><p>Open a private draft. Choose who sees it when you’re ready.</p>
 <div class="flex wrap">${workButton("choose", "Choose file", "primary")}${workButton("sample", "Try a sample")}</div></section>
 <h2>Recent files</h2><div class="panel entries">${files || "<p>Your private drafts will appear here.</p>"}</div>
 <h2>Shared with me</h2><div class="entries">${shares || "<p>When a teammate shares a snapshot, you’ll find it here.</p>"}</div>`
 }
 </section><aside class="roster"><h2 class="eyebrow">Online · ${others.filter((p) => p.online).length}</h2>${roster(true) || "<small>No teammates online</small>"}<h2 class="eyebrow">Offline</h2>${roster(false)}
 <p>${others.length ? "Choose a teammate to send a private message, even when they’re offline." : "Your teammates will appear here when they join."}</p></aside></div>`;
}

export function bindHomeDropzone(
  target: HTMLElement,
  ui: WorkspaceUi,
  api: WorkspaceApi,
  currentFiles: () => Home["files"],
): void {
  const picker = document.createElement("input");
  picker.type = "file";
  picker.accept = ".md,.markdown";

  async function upload(file: File): Promise<void> {
    if (!/\.(md|markdown)$/i.test(file.name) || file.size > 1_048_576) {
      throw new Error("Choose a Markdown file up to 1 MiB.");
    }
    const text = new TextDecoder("utf-8", { fatal: true }).decode(
      await file.arrayBuffer(),
    );
    if (text.includes("\0")) {
      throw new Error("Choose a UTF-8 Markdown file.");
    }
    if (ui.signal.aborted) return;
    if (currentFiles().some((f) => f.name === file.name)) {
      promptImportFile(ui, api.save, file.name, text);
      return;
    }
    const item = await api.save(file.name, text);
    await ui.go("file/" + String(item.id));
  }

  function handleFileList(list: FileList | null): void {
    const first = list?.[0];
    if (list?.length !== 1 || !first) {
      ui.notify("Choose one Markdown file.");
      return;
    }
    void upload(first).catch((err: unknown) =>
      ui.notify(err instanceof Error ? err.message : "Upload failed."),
    );
  }

  picker.onchange = () => handleFileList(picker.files);
  target.ondragover = (event) => {
    event.preventDefault();
    target.classList.add("dragging");
  };
  target.ondragleave = () => target.classList.remove("dragging");
  target.ondrop = (event) => {
    event.preventDefault();
    target.classList.remove("dragging");
    handleFileList(event.dataTransfer?.files ?? null);
  };
  target.onclick = (event) => {
    const action = (event.target as HTMLElement).closest("button")?.dataset
      .work;
    if (!action) return;
    event.stopPropagation();
    if (action === "choose") {
      picker.value = "";
      picker.click();
    } else if (action === "new") {
      promptImportFile(ui, api.save, "untitled.md", "");
    } else if (action === "sample") {
      promptImportFile(ui, api.save, "migration-plan.md", SAMPLE_MIGRATION_PLAN);
    }
  };
}
