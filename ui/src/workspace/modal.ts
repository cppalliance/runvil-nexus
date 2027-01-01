// Scope: Present workspace-scoped form modals and the new/imported Markdown file creation prompt.
// Excludes: Admin and confirmation dialogs belong to shell/dom, admin/provider-setup, and invitations/mail.

import type { Member } from "../transport/schemas";
import { escapeHtml } from "../shell/dom";

export interface WorkspaceUi {
  me: number;
  members: () => Member[];
  portrait: (id: number) => string;
  notify: (text: string) => void;
  go: (path: string) => Promise<void>;
  signal: AbortSignal;
}

export function openWorkspaceModal(
  title: string,
  body: string,
  submitLabel: string,
  signal: AbortSignal,
  commit: (data: FormData) => Promise<void>,
): void {
  if (signal.aborted) return;
  const dialog = document.createElement("dialog");
  dialog.className = "workspace-modal";
  dialog.setAttribute("aria-label", title);
  dialog.innerHTML = `<form><h2>${escapeHtml(title)}</h2>${body}<p role="alert"></p><div class="flex between"><button type="button" class="secondary">Cancel</button><button type="submit" class="primary">${escapeHtml(submitLabel)}</button></div></form>`;
  document.body.append(dialog);
  const close = (): void => dialog.close();
  signal.addEventListener("abort", close);
  dialog.onclose = () => {
    signal.removeEventListener("abort", close);
    dialog.remove();
  };
  const cancelBtn = dialog.querySelector<HTMLButtonElement>(
    'button[type="button"]',
  );
  if (cancelBtn) cancelBtn.onclick = close;
  const form = dialog.querySelector("form");
  if (!form) return;
  form.onsubmit = async (event) => {
    event.preventDefault();
    const btn = form.querySelector<HTMLButtonElement>(".primary");
    if (!btn || btn.disabled) return;
    btn.disabled = true;
    try {
      await commit(new FormData(form));
      close();
    } catch (err) {
      const alert = dialog.querySelector<HTMLElement>('[role="alert"]');
      if (alert) {
        alert.textContent =
          err instanceof Error ? err.message : "Please retry.";
      }
    } finally {
      btn.disabled = false;
    }
  };
  dialog.showModal();
}

export function promptImportFile(
  ui: WorkspaceUi,
  save: (name: string, body: string) => Promise<{ id: number }>,
  name: string,
  body: string,
): void {
  openWorkspaceModal(
    "New Markdown file",
    `<label>Filename<input name="name" value="${escapeHtml(name)}" required autofocus></label><p>Only you can see this file until you share a snapshot.</p>`,
    "Create file",
    ui.signal,
    async (data) => {
      const file = await save(String(data.get("name")).trim(), body);
      await ui.go("file/" + String(file.id));
    },
  );
}
