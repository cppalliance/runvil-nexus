import { RequestError } from "./api";
import type { WorkspaceApi, Draft } from "./workspace-api";
import {
  button,
  link,
  markdown,
  modal,
  importFile,
  escapeHtml as esc,
  stamp,
  type Ui,
} from "./workspace-ui";

// Serialize saves. Only the response for the exact text sent may clear its dirty state.
function autosave(
  ui: Ui,
  api: WorkspaceApi,
  id: number,
  draft: Draft,
  state: HTMLElement,
) {
  let saved = draft.body,
    idle = 0,
    deadline = 0,
    running: Promise<void> | undefined,
    conflict = false;
  const dirty = () => saved !== draft.body;
  const clear = () => {
    clearTimeout(idle);
    clearTimeout(deadline);
    deadline = 0;
  };
  const report = () => void flush().catch((err) => ui.notify(err.message));
  async function drain() {
    while (dirty()) {
      const body = draft.body;
      state.textContent = "Saving…";
      try {
        const result = await api.save(draft.name, body, id, draft.generation);
        draft.generation = result.generation;
        saved = body;
      } catch (err) {
        conflict = err instanceof RequestError && err.status === 409;
        state.innerHTML = conflict
          ? button("conflict", "Compare drafts") + button("copy", "Save a copy")
          : button("retry", "Unsaved · Retry");
        throw err;
      }
    }
    state.textContent = "Saved";
  }
  function flush() {
    clear();
    return (running ??= drain().finally(() => {
      running = undefined;
    }));
  }
  ui.signal.addEventListener("abort", clear);
  window.addEventListener(
    "beforeunload",
    (e) => {
      if (dirty() || running) {
        e.preventDefault();
        e.returnValue = true;
      }
    },
    { signal: ui.signal },
  );
  window.addEventListener(
    "keydown",
    (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        report();
      }
    },
    { signal: ui.signal },
  );
  return {
    flush,
    dirty,
    discard() {
      clear();
      draft.body = saved;
    },
    resume() {
      if (dirty() && !conflict) report();
    },
    change(body: string) {
      draft.body = body;
      if (conflict) return;
      state.textContent = "Unsaved";
      clearTimeout(idle);
      idle = window.setTimeout(report, 2000);
      deadline ||= window.setTimeout(report, 30000);
    },
  };
}

export async function edit(
  root: HTMLElement,
  id: number,
  api: WorkspaceApi,
  ui: Ui,
) {
  const draft = await api.open(id);
  if (ui.signal.aborted) return;
  root.innerHTML = `<section class="panel studio"><div class="wbar">
 ${link("home", "← Home")}<strong id="filename">${esc(draft.name)}</strong>
 <small>Private draft</small><span class="grow"></span><small id="save-state" role="status">Saved</small>
 ${button("history", "History")}${button("snapshot", "Save snapshot")}${button("share", "Share", "primary")}</div>
 <div class="wbar modes">${["Edit", "Split", "Preview"].map((m) => button(m, m)).join("")}<span class="grow"></span>${button("rename", "Rename", "")}${button("download", "Download", "")}</div>
 <div class="panes"><section class="source" hidden></section><article class="prose"></article></div></section>`;
  const find = (s: string) => root.querySelector<HTMLElement>(s)!;
  const save = autosave(ui, api, id, draft, find("#save-state"));
  const source = find(".source"),
    preview = find(".prose");
  let loading = false,
    renderTimer = 0;
  function render() {
    preview.innerHTML = draft.body
      ? markdown(draft.body)
      : "<p>This file is empty. Choose Edit to begin.</p>";
  }
  function change(text: string) {
    save.change(text);
    clearTimeout(renderTimer);
    if (!preview.hidden) renderTimer = window.setTimeout(render, 160);
  }
  async function mode(name: string) {
    for (const btn of root.querySelectorAll("button[data-work]"))
      btn.setAttribute(
        "aria-pressed",
        String(btn.getAttribute("data-work") === name),
      );
    source.hidden = name === "Preview";
    preview.hidden = name === "Edit";
    if (!preview.hidden) render();
    if (source.hidden || loading) return;
    loading = true;
    try {
      const url = "/editor-v1.js";
      const editor: typeof import("./editor") = await import(url);
      if (!ui.signal.aborted)
        ui.signal.addEventListener(
          "abort",
          editor.mount(source, draft.body, change),
        );
    } catch {
      const area = document.createElement("textarea");
      area.setAttribute("aria-label", "Markdown source");
      area.value = draft.body;
      area.oninput = () => change(area.value);
      source.replaceChildren(area);
    }
  }
  await mode(draft.body ? "Preview" : "Edit");
  const restart = () => ui.go("file/" + id);
  async function history(before?: number) {
    const page = await api.open(id, before);
    const last = page.history.at(-1);
    modal(
      "Snapshot history",
      page.history
        .map(
          (h) => `<div class="history-item">
 ${link("review/" + h.id, "v" + h.version + " · " + esc(h.name))} <small>${stamp(h.created)} · ${esc(h.note)}</small>
 <div class="flex wrap">${button("restore/" + h.id, "Restore")}${button("compare/" + h.id, "Compare")}
 ${h.readers.map((m) => button("revoke/" + m, "Revoke " + esc(ui.members().find((p) => p.id === m)?.name ?? "member"))).join("")}</div></div>`,
        )
        .join("") +
        (page.history.length === 30 && last
          ? button("older/" + last.version, "Older snapshots")
          : ""),
      "Done",
      ui.signal,
      async () => {},
    );
    const dialog = document.querySelector<HTMLDialogElement>(
      ".workspace-modal[open]",
    )!;
    dialog.onclick = (e) => {
      const action = (e.target as HTMLElement).closest("button")?.dataset.work;
      if (!action) return;
      const [kind, value] = action.split("/"),
        key = Number(value);
      dialog.close();
      void (async () => {
        if (kind === "older") return history(key);
        if (kind === "compare") return compare((await api.review(key)).body);
        if (
          kind === "restore" &&
          confirm(
            "Restore this text? Your current draft will be kept as a snapshot.",
          )
        ) {
          await save.flush();
          await api.restore(id, draft.generation, key);
          await restart();
        }
        if (
          kind === "revoke" &&
          confirm("Remove this reader from every snapshot of this document?")
        ) {
          await api.revoke(id, key);
          ui.notify("Access removed.");
          await history();
        }
      })().catch((err) => ui.notify(err.message));
    };
  }
  function compare(body: string, reload = false) {
    modal(
      "Compare drafts",
      `<div class="comparison"><section>Your draft<pre>${esc(draft.body)}</pre></section><section>Server copy<pre>${esc(body)}</pre></section></div>`,
      reload ? "Discard local edits and reload" : "Done",
      ui.signal,
      async () => {
        if (reload) {
          save.discard();
          await restart();
        }
      },
    );
  }
  async function act(action: string) {
    switch (action) {
      case "Preview":
      case "Edit":
      case "Split":
        return mode(action);
      case "retry":
        return save.flush();
      case "history":
        return history();
      case "copy":
        return importFile(
          ui,
          async (name, body) => {
            const result = await api.save(name, body);
            save.discard();
            return result;
          },
          "copy-" + draft.name,
          draft.body,
        );
      case "conflict":
        return compare((await api.open(id)).body, true);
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
        await save.flush();
        return modal(
          "Rename draft",
          `<label>Filename<input required name="name" value="${esc(draft.name)}"></label>`,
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
            find("#filename").textContent = name;
          },
        );
      case "share":
      case "snapshot": {
        await save.flush();
        const sharing = action === "share",
          members = ui.members().filter((m) => m.id !== ui.me);
        const generation = draft.generation;
        const latest = sharing ? (await api.open(id)).history[0] : undefined;
        const existing =
          latest &&
          latest.name === draft.name &&
          (await api.review(latest.id)).body === draft.body
            ? latest.readers
            : [];
        if (ui.signal.aborted) return;
        if (save.dirty() || generation !== draft.generation)
          throw Error("The draft changed. Review your edits and try again.");
        modal(
          sharing ? "Share a snapshot" : "Save snapshot",
          `<strong>${esc(draft.name)}</strong>
 ${
   sharing
     ? `<p>Choose readers. ${existing.length ? "Checked readers already have this revision. New readers can also see its discussion." : "Other revisions keep their own readers."}</p>
 ${members.map((m) => `<label class="check"><input type="checkbox" name="reader" value="${m.id}" ${existing.includes(m.id) ? "checked disabled" : ""}>${ui.portrait(m.id)} ${esc(m.name)}</label>`).join("") || "<p>Invite a teammate first.</p>"}`
     : ""
 }
 <label>Note for a new snapshot<input name="note" maxlength="200"></label>
 <details><summary>Preview text</summary><article class="prose">${markdown(draft.body)}</article></details>`,
          sharing ? "Share" : "Save snapshot",
          ui.signal,
          async (data) => {
            const readers = data.getAll("reader").map(Number);
            if (sharing && !readers.length && !existing.length)
              throw Error("Select at least one reader.");
            const { edition } = await api.snapshot(
              id,
              generation,
              String(data.get("note")),
              readers,
            );
            if (sharing) await ui.go("review/" + edition);
            else
              ui.notify(
                "Snapshot saved. Unchanged text reuses the latest version.",
              );
          },
        );
      }
    }
  }

  root.onclick = (e) => {
    const b = (e.target as HTMLElement).closest("button");
    if (!b?.dataset.work) return;
    e.stopPropagation();
    b.disabled = true;
    void act(b.dataset.work)
      .catch((err) => ui.notify(err.message))
      .finally(() => (b.disabled = false));
  };
  return save;
}
