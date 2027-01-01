// Scope: Mount the private Markdown draft studio, lazy CodeMirror source pane, preview, and snapshot/share dialogs.
// Excludes: Autosave state transitions belong to workspace/autosave and live discussions belong to workspace/conversation.

import { RequestError, type WorkspaceApi } from "../transport/client";
import { escapeHtml, formatStamp, queryRequired } from "../shell/dom";
import {
  createAutosaveController,
  type AutosaveController,
  type SavePhase,
} from "./autosave";
import { navLink, renderMarkdown, workButton } from "./markdown";
import { openWorkspaceModal, promptImportFile, type WorkspaceUi } from "./modal";

function paintSavePhase(el: HTMLElement, phase: SavePhase): void {
  switch (phase) {
    case "saved":
      el.textContent = "Saved";
      break;
    case "unsaved":
      el.textContent = "Unsaved";
      break;
    case "saving":
      el.textContent = "Saving…";
      break;
    case "conflict":
      el.innerHTML =
        workButton("conflict", "Compare drafts") +
        workButton("copy", "Save a copy");
      break;
    case "error":
      el.innerHTML = workButton("retry", "Unsaved · Retry");
      break;
  }
}

export async function mountDraftStudio(
  root: HTMLElement,
  id: number,
  api: WorkspaceApi,
  ui: WorkspaceUi,
): Promise<AutosaveController | undefined> {
  const draft = await api.open(id);
  if (ui.signal.aborted) return undefined;

  root.innerHTML = `<section class="panel studio"><div class="wbar">
 ${navLink("home", "← Home")}<strong id="filename">${escapeHtml(draft.name)}</strong>
 <small>Private draft</small><span class="grow"></span><small id="save-state" role="status">Saved</small>
 ${workButton("history", "History")}${workButton("snapshot", "Save snapshot")}${workButton("share", "Share", "primary")}</div>
 <div class="wbar modes">${["Edit", "Split", "Preview"].map((m) => workButton(m, m)).join("")}<span class="grow"></span>${workButton("rename", "Rename", "")}${workButton("download", "Download", "")}</div>
 <div class="panes"><section class="source" hidden></section><article class="prose"></article></div></section>`;

  const stateEl = queryRequired("#save-state", root);
  const source = queryRequired(".source", root);
  const preview = queryRequired(".prose", root);
  const filenameEl = queryRequired("#filename", root);

  const autosave = createAutosaveController({
    draft,
    save: (name, body, generation) => api.save(name, body, id, generation),
    isConflict: (err) => err instanceof RequestError && err.status === 409,
    onPhase: (phase) => paintSavePhase(stateEl, phase),
    onError: (err) =>
      ui.notify(err instanceof Error ? err.message : "Save failed."),
  });

  ui.signal.addEventListener("abort", () => autosave.dispose());
  window.addEventListener(
    "beforeunload",
    (event) => {
      if (autosave.dirty() || autosave.phase() === "saving") {
        event.preventDefault();
        event.returnValue = true;
      }
    },
    { signal: ui.signal },
  );
  window.addEventListener(
    "keydown",
    (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void autosave
          .flush()
          .catch((err: unknown) =>
            ui.notify(err instanceof Error ? err.message : "Save failed."),
          );
      }
    },
    { signal: ui.signal },
  );

  let loadingEditor = false;
  let renderTimer = 0;

  function renderPreview(): void {
    preview.innerHTML = draft.body
      ? renderMarkdown(draft.body)
      : "<p>This file is empty. Choose Edit to begin.</p>";
  }

  function onEdit(text: string): void {
    autosave.change(text);
    clearTimeout(renderTimer);
    if (!preview.hidden) renderTimer = window.setTimeout(renderPreview, 160);
  }

  async function setMode(name: string): Promise<void> {
    for (const btn of root.querySelectorAll("button[data-work]")) {
      btn.setAttribute(
        "aria-pressed",
        String(btn.getAttribute("data-work") === name),
      );
    }
    source.hidden = name === "Preview";
    preview.hidden = name === "Edit";
    if (!preview.hidden) renderPreview();
    if (source.hidden || loadingEditor) return;
    loadingEditor = true;
    try {
      const url = "/editor-v1.js";
      const editor: typeof import("../editor") = await import(url);
      if (!ui.signal.aborted) {
        ui.signal.addEventListener(
          "abort",
          editor.mount(source, draft.body, onEdit),
        );
      }
    } catch {
      const area = document.createElement("textarea");
      area.setAttribute("aria-label", "Markdown source");
      area.value = draft.body;
      area.oninput = () => onEdit(area.value);
      source.replaceChildren(area);
    }
  }

  await setMode(draft.body ? "Preview" : "Edit");
  const reloadDraft = (): Promise<void> => ui.go("file/" + String(id));

  function openCompare(serverBody: string, allowDiscard = false): void {
    openWorkspaceModal(
      "Compare drafts",
      `<div class="comparison"><section>Your draft<pre>${escapeHtml(draft.body)}</pre></section><section>Server copy<pre>${escapeHtml(serverBody)}</pre></section></div>`,
      allowDiscard ? "Discard local edits and reload" : "Done",
      ui.signal,
      async () => {
        if (allowDiscard) {
          autosave.discard();
          await reloadDraft();
        }
      },
    );
  }

  async function openHistory(before?: number): Promise<void> {
    const page = await api.open(id, before);
    const last = page.history.at(-1);
    openWorkspaceModal(
      "Snapshot history",
      page.history
        .map(
          (h) => `<div class="history-item">
 ${navLink("review/" + String(h.id), "v" + String(h.version) + " · " + escapeHtml(h.name))} <small>${formatStamp(h.created)} · ${escapeHtml(h.note)}</small>
 <div class="flex wrap">${workButton("restore/" + String(h.id), "Restore")}${workButton("compare/" + String(h.id), "Compare")}
 ${h.readers.map((m) => workButton("revoke/" + String(m), "Revoke " + escapeHtml(ui.members().find((p) => p.id === m)?.name ?? "member"))).join("")}</div></div>`,
        )
        .join("") +
        (page.history.length === 30 && last
          ? workButton("older/" + String(last.version), "Older snapshots")
          : ""),
      "Done",
      ui.signal,
      async () => {},
    );
    const dialog = document.querySelector<HTMLDialogElement>(
      ".workspace-modal[open]",
    );
    if (!dialog) return;
    dialog.onclick = (event) => {
      const action = (event.target as HTMLElement).closest("button")?.dataset
        .work;
      if (!action) return;
      const [kind, rawKey] = action.split("/");
      const key = Number(rawKey);
      dialog.close();
      void (async () => {
        if (kind === "older") return openHistory(key);
        if (kind === "compare") {
          openCompare((await api.review(key)).body);
          return;
        }
        if (
          kind === "restore" &&
          confirm(
            "Restore this text? Your current draft will be kept as a snapshot.",
          )
        ) {
          await autosave.flush();
          await api.restore(id, draft.generation, key);
          await reloadDraft();
        }
        if (
          kind === "revoke" &&
          confirm("Remove this reader from every snapshot of this document?")
        ) {
          await api.revoke(id, key);
          ui.notify("Access removed.");
          await openHistory();
        }
      })().catch((err: unknown) =>
        ui.notify(err instanceof Error ? err.message : "Action failed."),
      );
    };
  }

  async function act(action: string): Promise<void> {
    switch (action) {
      case "Preview":
      case "Edit":
      case "Split":
        return setMode(action);
      case "retry":
        return autosave.flush();
      case "history":
        return openHistory();
      case "copy":
        promptImportFile(
          ui,
          async (name, body) => {
            const result = await api.save(name, body);
            autosave.discard();
            return result;
          },
          "copy-" + draft.name,
          draft.body,
        );
        return;
      case "conflict":
        openCompare((await api.open(id)).body, true);
        return;
      case "download": {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(
          new Blob([draft.body], { type: "text/markdown" }),
        );
        a.download = draft.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        return;
      }
      case "rename":
        await autosave.flush();
        openWorkspaceModal(
          "Rename draft",
          `<label>Filename<input required name="name" value="${escapeHtml(draft.name)}"></label>`,
          "Rename",
          ui.signal,
          async (data) => {
            const name = String(data.get("name")).trim();
            const result = await api.save(
              name,
              draft.body,
              id,
              draft.generation,
            );
            draft.name = name;
            draft.generation = result.generation;
            filenameEl.textContent = name;
          },
        );
        return;
      case "share":
      case "snapshot": {
        await autosave.flush();
        const sharing = action === "share";
        const members = ui.members().filter((m) => m.id !== ui.me);
        const generation = draft.generation;
        const latest = sharing ? (await api.open(id)).history[0] : undefined;
        const existing =
          latest &&
          latest.name === draft.name &&
          (await api.review(latest.id)).body === draft.body
            ? latest.readers
            : [];
        if (ui.signal.aborted) return;
        if (autosave.dirty() || generation !== draft.generation) {
          throw new Error(
            "The draft changed. Review your edits and try again.",
          );
        }
        openWorkspaceModal(
          sharing ? "Share a snapshot" : "Save snapshot",
          `<strong>${escapeHtml(draft.name)}</strong>
 ${
   sharing
     ? `<p>Choose readers. ${existing.length ? "Checked readers already have this revision. New readers can also see its discussion." : "Other revisions keep their own readers."}</p>
 ${members.map((m) => `<label class="check"><input type="checkbox" name="reader" value="${m.id}" ${existing.includes(m.id) ? "checked disabled" : ""}>${ui.portrait(m.id)} ${escapeHtml(m.name)}</label>`).join("") || "<p>Invite a teammate first.</p>"}`
     : ""
 }
 <label>Note for a new snapshot<input name="note" maxlength="200"></label>
 <details><summary>Preview text</summary><article class="prose">${renderMarkdown(draft.body)}</article></details>`,
          sharing ? "Share" : "Save snapshot",
          ui.signal,
          async (data) => {
            const readers = data.getAll("reader").map(Number);
            if (sharing && !readers.length && !existing.length) {
              throw new Error("Select at least one reader.");
            }
            const { edition } = await api.snapshot(
              id,
              generation,
              String(data.get("note")),
              readers,
            );
            if (sharing) await ui.go("review/" + String(edition));
            else {
              ui.notify(
                "Snapshot saved. Unchanged text reuses the latest version.",
              );
            }
          },
        );
        return;
      }
    }
  }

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

  return autosave;
}
