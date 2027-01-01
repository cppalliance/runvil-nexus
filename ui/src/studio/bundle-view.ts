// Scope: Render the empty drag-and-drop bundle creator, active multi-file bundle viewer, timeline graph, and patch modal.
// Excludes: WebRTC presence tiles belong to studio/presence-strip and assistant chat belongs to studio/assistant-pane.

import type {
  BundleDetail,
  BundleFile,
  TimelineNode,
} from "../transport/schemas";
import { escapeHtml, formatStamp } from "../shell/dom";

export interface BundleViewState {
  detail: BundleDetail;
  selfId: number;
  isAdmin: boolean;
  selectedNodeId: string;
  activeFile: string;
  viewMode: "doc" | "diff";
  logOpen: boolean;
}

export interface BundleViewCallbacks {
  onSelectFile: (path: string) => void;
  onSelectMode: (mode: "doc" | "diff") => void;
  onToggleLog: () => void;
  onSelectNode: (node: TimelineNode) => void;
  onAskAssistant: (node: TimelineNode) => void;
  onApplyPatch: (patchDbId: number) => Promise<void>;
  onRollback: (revDbId: number) => Promise<void>;
  onSubmitPatch: (payload: {
    base_revision_id: number;
    title: string;
    description: string;
    files: BundleFile[];
  }) => Promise<void>;
}

export interface DropzoneCallbacks {
  onPublish: (name: string, files: BundleFile[]) => Promise<void>;
  onNotify: (msg: string) => void;
}

function formatBytes(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
}

function initialsOf(name: string): string {
  return name
    .trim()
    .split(/\s+/u)
    .slice(0, 2)
    .map((part) => Array.from(part)[0] ?? "")
    .join("")
    .toUpperCase();
}

export function mountBundleDropzone(
  container: HTMLElement,
  callbacks: DropzoneCallbacks,
  signal: AbortSignal,
): void {
  const staged: Array<{ name: string; size: number; body: string }> = [];

  container.innerHTML = `<section class="st-empty-web" aria-label="Create shared bundle">
    <div class="st-drop-card" id="st-drop-card">
      <div class="st-drop-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/>
          <polyline points="14 2 14 8 20 8"/>
          <line x1="12" y1="18" x2="12" y2="12"/>
          <polyline points="9 15 12 12 15 15"/>
        </svg>
      </div>
      <h2>No bundle open</h2>
      <p>Drag Markdown or code files from File Explorer onto this card to start a shared bundle.</p>
      <div class="flex wrap" style="justify-content:center;">
        <label class="file primary">Choose files<input id="st-file-input" type="file" multiple accept=".md,.markdown,.txt,.rs,.ts,.js,.json,.toml,.yaml,.yml,.css,.html,text/*"></label>
        <button type="button" class="secondary" id="st-sample-bundle">Try a sample bundle</button>
      </div>
      <div class="st-staged-box" id="st-staged-box" hidden>
        <div class="st-staged-list" id="st-staged-list"></div>
        <div class="st-staged-row">
          <input id="st-bundle-name" type="text" maxlength="120" placeholder="Bundle name" aria-label="Bundle name">
          <button type="button" id="st-publish-btn" class="primary">Publish</button>
        </div>
      </div>
    </div>
  </section>`;

  const dropCard = container.querySelector<HTMLElement>("#st-drop-card");
  const fileInput = container.querySelector<HTMLInputElement>("#st-file-input");
  const stagedBox = container.querySelector<HTMLElement>("#st-staged-box");
  const stagedList = container.querySelector<HTMLElement>("#st-staged-list");
  const nameInput = container.querySelector<HTMLInputElement>("#st-bundle-name");
  const publishBtn = container.querySelector<HTMLButtonElement>("#st-publish-btn");
  const sampleBtn = container.querySelector<HTMLButtonElement>("#st-sample-bundle");
  if (
    !dropCard ||
    !fileInput ||
    !stagedBox ||
    !stagedList ||
    !nameInput ||
    !publishBtn ||
    !sampleBtn
  ) {
    return;
  }

  function renderStaged(): void {
    if (!stagedBox || !stagedList || !nameInput) return;
    stagedBox.hidden = staged.length === 0;
    stagedList.replaceChildren();
    staged.forEach((f, idx) => {
      const row = document.createElement("div");
      row.className = "st-staged-item";
      row.innerHTML = `<span>${escapeHtml(f.name)} <small>${formatBytes(f.size)}</small></span>`;
      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "st-staged-rm";
      rm.textContent = "×";
      rm.setAttribute("aria-label", `Remove ${f.name}`);
      rm.onclick = () => {
        staged.splice(idx, 1);
        renderStaged();
      };
      row.append(rm);
      stagedList.append(row);
    });
    const first = staged[0];
    if (!nameInput.value.trim() && first) {
      nameInput.value = first.name.replace(/\.[^.]+$/, "");
    }
  }

  async function ingest(files: FileList): Promise<void> {
    for (const file of Array.from(files)) {
      if (file.size > 262_144) {
        callbacks.onNotify(`${file.name} exceeds 256 KiB.`);
        continue;
      }
      const body = await file.text();
      if (body.includes("\0")) {
        callbacks.onNotify(`${file.name} appears to be binary.`);
        continue;
      }
      const existing = staged.findIndex((s) => s.name === file.name);
      if (existing >= 0) staged.splice(existing, 1);
      staged.push({ name: file.name, size: file.size, body });
    }
    renderStaged();
  }

  for (const evt of ["dragenter", "dragover"] as const) {
    dropCard.addEventListener(evt, (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropCard.classList.add("st-dragging");
    });
  }
  for (const evt of ["dragleave", "dragend"] as const) {
    dropCard.addEventListener(evt, (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!dropCard.contains(e.relatedTarget as Node | null)) {
        dropCard.classList.remove("st-dragging");
      }
    });
  }
  dropCard.addEventListener("drop", (e) => {
    e.preventDefault();
    e.stopPropagation();
    dropCard.classList.remove("st-dragging");
    if (e.dataTransfer?.files.length) {
      void ingest(e.dataTransfer.files);
    }
  });

  window.addEventListener("dragover", (e) => e.preventDefault(), { signal });
  window.addEventListener(
    "drop",
    (e) => {
      e.preventDefault();
      if (e.dataTransfer?.files.length && dropCard.isConnected) {
        void ingest(e.dataTransfer.files);
      }
    },
    { signal },
  );

  fileInput.onchange = () => {
    if (fileInput.files?.length) {
      void ingest(fileInput.files);
      fileInput.value = "";
    }
  };

  sampleBtn.onclick = () => {
    staged.length = 0;
    staged.push(
      {
        name: "refactor-plan.md",
        size: 312,
        body: "# Presence Signaling Refactor\n\nKeep room membership capped at 8 reserved slots per project.\nUse WebRTC mesh (at most 7 peer streams per participant).\n\n## Speaking indicator\nShow a static speaker icon when audio crosses the threshold.\nHold the indicator for 750 ms so brief pauses never flicker.\n",
      },
      {
        name: "live.rs",
        size: 268,
        body: "pub const MAX_ROOM_SLOTS: usize = 8;\npub const SPEAK_HOLD_MS: u64 = 750;\n\npub struct SlotState {\n    pub member_id: i32,\n    pub connected: bool,\n    pub muted: bool,\n}\n\npub fn peer_budget(slots: usize) -> usize {\n    slots.saturating_sub(1)\n}\n",
      },
    );
    nameInput.value = "Refactor: Presence Signaling";
    renderStaged();
  };

  publishBtn.onclick = () => {
    if (staged.length === 0 || publishBtn.disabled) return;
    publishBtn.disabled = true;
    const bundleName = nameInput.value.trim() || staged[0]?.name || "Untitled bundle";
    const payload = staged.map((f) => ({ path: f.name, body: f.body }));
    void callbacks
      .onPublish(bundleName, payload)
      .catch((err: unknown) =>
        callbacks.onNotify(
          err instanceof Error ? err.message : "Could not publish bundle.",
        ),
      )
      .finally(() => {
        publishBtn.disabled = false;
      });
  };
}

function openProposePatchModal(
  baseNode: TimelineNode,
  activePath: string,
  signal: AbortSignal,
  submit: BundleViewCallbacks["onSubmitPatch"],
): void {
  if (signal.aborted) return;
  const currentFile =
    baseNode.files.find((f) => f.path === activePath) ?? baseNode.files[0];
  if (!currentFile) return;

  const dialog = document.createElement("dialog");
  dialog.className = "workspace-modal st-patch-modal";
  dialog.setAttribute("aria-label", "Propose a patch");
  dialog.innerHTML = `<form>
    <h2>Propose patch · base ${escapeHtml(baseNode.node_id)}</h2>
    <label>Patch title<input name="title" required maxlength="140" placeholder="Keep legacy field during rollout"></label>
    <label>Description<input name="description" maxlength="1000" placeholder="Why this change helps the bundle"></label>
    <label>File to edit<select name="path">${baseNode.files.map((f) => `<option value="${escapeHtml(f.path)}" ${f.path === currentFile.path ? "selected" : ""}>${escapeHtml(f.path)}</option>`).join("")}</select></label>
    <label>Proposed contents<textarea name="body" rows="12" required></textarea></label>
    <p role="alert"></p>
    <div class="flex between">
      <button type="button" class="secondary" data-cancel>Cancel</button>
      <button type="submit" class="primary">Submit patch</button>
    </div>
  </form>`;

  document.body.append(dialog);
  const close = (): void => dialog.close();
  signal.addEventListener("abort", close);
  dialog.onclose = () => {
    signal.removeEventListener("abort", close);
    dialog.remove();
  };
  dialog.querySelector<HTMLButtonElement>("[data-cancel]")?.addEventListener(
    "click",
    close,
  );

  const select = dialog.querySelector<HTMLSelectElement>('select[name="path"]');
  const bodyEl = dialog.querySelector<HTMLTextAreaElement>(
    'textarea[name="body"]',
  );
  const drafts = new Map<string, string>(
    baseNode.files.map((f) => [f.path, f.body]),
  );
  let editingPath = currentFile.path;
  if (bodyEl) bodyEl.value = drafts.get(editingPath) ?? "";

  if (select && bodyEl) {
    select.onchange = () => {
      drafts.set(editingPath, bodyEl.value);
      editingPath = select.value;
      bodyEl.value = drafts.get(editingPath) ?? "";
    };
  }

  const form = dialog.querySelector("form");
  if (form) {
    form.onsubmit = async (event) => {
      event.preventDefault();
      const btn = form.querySelector<HTMLButtonElement>('button[type="submit"]');
      if (!btn || btn.disabled) return;
      if (bodyEl) drafts.set(editingPath, bodyEl.value);
      const data = new FormData(form);
      btn.disabled = true;
      try {
        const files: BundleFile[] = baseNode.files.map((f) => ({
          path: f.path,
          body: drafts.get(f.path) ?? f.body,
        }));
        await submit({
          base_revision_id: baseNode.db_id,
          title: String(data.get("title")).trim(),
          description: String(data.get("description") ?? "").trim(),
          files,
        });
        close();
      } catch (err) {
        const alert = dialog.querySelector<HTMLElement>('[role="alert"]');
        if (alert) {
          alert.textContent =
            err instanceof Error ? err.message : "Could not submit patch.";
        }
      } finally {
        btn.disabled = false;
      }
    };
  }

  dialog.showModal();
}

export function renderBundleView(
  container: HTMLElement,
  state: BundleViewState,
  callbacks: BundleViewCallbacks,
  signal: AbortSignal,
): void {
  const { detail } = state;
  const node =
    detail.timeline.find((n) => n.node_id === state.selectedNodeId) ??
    detail.timeline[0];
  if (!node) return;

  const headCommit =
    detail.timeline.find((n) => n.kind === "commit" && n.status === "head") ??
    detail.timeline.find((n) => n.kind === "commit") ??
    node;

  const activeFile = node.files.some((f) => f.path === state.activeFile)
    ? state.activeFile
    : (node.files[0]?.path ?? "");

  const openPatches = detail.timeline.filter(
    (n) => n.kind === "patch" && n.status === "open",
  ).length;

  const revBadgeClass =
    node.kind === "patch" ? "st-rev st-rev-fork" : "st-rev";
  const revBadgeText =
    node.kind === "patch"
      ? `${node.node_id} · fork of ${node.parent ?? "r1"}`
      : node.status === "head"
        ? `${node.node_id} · head`
        : node.node_id;

  const viewersMarkup = detail.viewers
    .map(
      (v) =>
        `<span class="st-viewer-av" title="${escapeHtml(v.name)} is viewing">${
          v.avatar
            ? `<img src="${escapeHtml(v.avatar)}" alt="${escapeHtml(v.name)}" width="22" height="22" referrerpolicy="no-referrer">`
            : `<span>${escapeHtml(initialsOf(v.name))}</span>`
        }</span>`,
    )
    .join("");

  const canManage = detail.owner === state.selfId || state.isAdmin;

  container.innerHTML = `<section class="st-bundle-panel">
    <div class="st-bundle-bar">
      <div class="st-bundle-title">
        <span class="st-eyebrow">Bundle</span>
        <strong>${escapeHtml(detail.name)}</strong>
        <span class="${revBadgeClass}">${escapeHtml(revBadgeText)}</span>
      </div>
      <div class="st-bundle-right">
        <div class="st-viewer-stack" title="People currently viewing this bundle">${viewersMarkup}</div>
        <button type="button" class="secondary st-compact-btn" id="st-propose-btn">+ Patch</button>
        <button type="button" class="secondary st-compact-btn" id="st-log-toggle" aria-pressed="${String(state.logOpen)}">
          Log${openPatches ? ` <span class="st-patch-badge">${openPatches}</span>` : ""}
        </button>
      </div>
    </div>

    <div class="st-tab-bar">
      <div class="st-tabs" id="st-file-tabs">
        ${node.files
          .map(
            (f) =>
              `<button type="button" class="st-tab ${f.path === activeFile ? "st-tab-active" : ""}" data-path="${escapeHtml(f.path)}">${escapeHtml(f.path)}</button>`,
          )
          .join("")}
      </div>
      <div class="st-mode-switch">
        <button type="button" data-mode="doc" aria-pressed="${String(state.viewMode === "doc")}">Document</button>
        <button type="button" data-mode="diff" aria-pressed="${String(state.viewMode === "diff")}">Diff</button>
      </div>
    </div>

    <div class="st-bundle-main">
      <div class="st-doc-col">
        <div class="st-code-body" id="st-code-body"></div>
        <div class="st-action-bar" id="st-action-bar" ${node.status === "head" ? "hidden" : ""}>
          <div class="st-action-info">
            <strong>${escapeHtml(node.node_id)}: ${escapeHtml(node.title)}</strong>
            <small>${escapeHtml(node.author_name)} · ${escapeHtml(node.description || formatStamp(node.created))}</small>
          </div>
          <div class="st-action-btns">
            <a class="secondary st-compact-btn" href="/api/v1/studio/bundles/${detail.id}/export/${encodeURIComponent(node.node_id)}" download>Download .patch</a>
            <button type="button" class="secondary st-compact-btn" id="st-ask-node">Ask assistant</button>
            ${node.kind === "patch" && node.status === "open" && canManage ? `<button type="button" class="primary st-compact-btn" id="st-apply-node">Apply</button>` : ""}
            ${node.kind === "commit" && node.status !== "head" && canManage ? `<button type="button" class="primary st-compact-btn" id="st-rollback-node">Roll back</button>` : ""}
          </div>
        </div>
      </div>

      <aside class="st-log-drawer" id="st-log-drawer" ${state.logOpen ? "" : "hidden"} aria-label="Bundle timeline">
        <div class="st-pane-head"><span>Timeline</span><span>newest first</span></div>
        <div class="st-log-list" id="st-log-list"></div>
      </aside>
    </div>
  </section>`;

  // Render Document or Diff lines.
  const codeBody = container.querySelector<HTMLElement>("#st-code-body");
  if (codeBody) {
    const diffRows = node.diffs[activeFile];
    if (state.viewMode === "diff" && diffRows && diffRows.length > 0) {
      codeBody.innerHTML = diffRows
        .map((row) => {
          const cls =
            row.t === "add"
              ? "st-diff-add"
              : row.t === "del"
                ? "st-diff-del"
                : "";
          const mark = row.t === "add" ? "+" : row.t === "del" ? "−" : " ";
          return `<div class="st-code-line ${cls}"><span class="st-ln">${mark}${row.ln}</span><span class="st-code-text">${escapeHtml(row.s) || " "}</span></div>`;
        })
        .join("");
    } else {
      const file = node.files.find((f) => f.path === activeFile);
      const lines = (file?.body ?? "").split("\n");
      codeBody.innerHTML = lines
        .map(
          (line, idx) =>
            `<div class="st-code-line"><span class="st-ln">${idx + 1}</span><span class="st-code-text">${escapeHtml(line) || " "}</span></div>`,
        )
        .join("");
    }
  }

  // Render SVG git-style timeline rows.
  const logList = container.querySelector<HTMLElement>("#st-log-list");
  if (logList) {
    detail.timeline.forEach((entry, idx) => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = `st-log-row ${entry.kind === "patch" ? "st-log-patch" : ""} ${entry.node_id === node.node_id ? "st-log-selected" : ""}`;
      const isFork = entry.branch === 1;
      const mainX = 12;
      const forkX = 26;
      const cx = isFork ? forkX : mainX;
      const color = isFork
        ? "#c5a8f0"
        : entry.status === "head"
          ? "#e4b570"
          : "#8f95a1";
      const svg = `<svg class="st-log-graph" viewBox="0 0 38 56" preserveAspectRatio="none" aria-hidden="true">
        ${idx > 0 ? `<line x1="${mainX}" y1="0" x2="${mainX}" y2="28" stroke="#505661" stroke-width="1.6"/>` : ""}
        ${idx < detail.timeline.length - 1 ? `<line x1="${mainX}" y1="28" x2="${mainX}" y2="56" stroke="#505661" stroke-width="1.6"/>` : ""}
        ${isFork ? `<path d="M${forkX} 28 Q${forkX} 48 ${mainX} 56" stroke="#c5a8f0" stroke-width="1.5" fill="none"/>` : ""}
        <circle cx="${cx}" cy="28" r="${entry.status === "head" ? 4.8 : 4}" fill="${color}" stroke="#111316" stroke-width="1.5"/>
      </svg>`;
      const kindLabel =
        entry.kind === "patch"
          ? `${entry.status} · base ${entry.parent ?? "r1"}`
          : entry.status === "head"
            ? "head"
            : "commit";
      row.innerHTML = `${svg}<div class="st-log-meta">
        <div class="st-log-top"><span class="st-log-id">${escapeHtml(entry.node_id)}</span><span class="st-log-kind">${escapeHtml(kindLabel)}</span></div>
        <div class="st-log-title">${escapeHtml(entry.title)}</div>
        <div class="st-log-sub">${escapeHtml(entry.author_name)} · ${formatStamp(entry.created)}</div>
      </div>`;
      row.onclick = () => callbacks.onSelectNode(entry);
      logList.append(row);
    });
  }

  // Bind controls.
  container
    .querySelectorAll<HTMLButtonElement>("#st-file-tabs button")
    .forEach((btn) => {
      btn.onclick = () => {
        if (btn.dataset.path) callbacks.onSelectFile(btn.dataset.path);
      };
    });
  container
    .querySelectorAll<HTMLButtonElement>(".st-mode-switch button")
    .forEach((btn) => {
      btn.onclick = () => {
        const mode = btn.dataset.mode;
        if (mode === "doc" || mode === "diff") callbacks.onSelectMode(mode);
      };
    });
  container
    .querySelector<HTMLButtonElement>("#st-log-toggle")
    ?.addEventListener("click", callbacks.onToggleLog);
  container
    .querySelector<HTMLButtonElement>("#st-propose-btn")
    ?.addEventListener("click", () => {
      const base = node.kind === "commit" ? node : headCommit;
      openProposePatchModal(base, activeFile, signal, callbacks.onSubmitPatch);
    });
  container
    .querySelector<HTMLButtonElement>("#st-ask-node")
    ?.addEventListener("click", () => callbacks.onAskAssistant(node));
  container
    .querySelector<HTMLButtonElement>("#st-apply-node")
    ?.addEventListener("click", (e) => {
      const btn = e.currentTarget as HTMLButtonElement;
      btn.disabled = true;
      void callbacks.onApplyPatch(node.db_id).finally(() => {
        btn.disabled = false;
      });
    });
  container
    .querySelector<HTMLButtonElement>("#st-rollback-node")
    ?.addEventListener("click", (e) => {
      const btn = e.currentTarget as HTMLButtonElement;
      btn.disabled = true;
      void callbacks.onRollback(node.db_id).finally(() => {
        btn.disabled = false;
      });
    });
}
