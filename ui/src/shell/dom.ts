// Scope: Shared HTML escaping, date/time formatting, DOM queries, and modal confirmation prompts.
// Excludes: Feature-specific views belong to their feature folders; theme and clipboard belong to shell siblings.

export function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (ch) => "&#" + String(ch.charCodeAt(0)) + ";",
  );
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function formatStamp(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function queryRequired<T extends HTMLElement = HTMLElement>(
  selector: string,
  root: ParentNode = document,
): T {
  const node = root.querySelector<T>(selector);
  if (!node) throw new Error(`Missing required element: ${selector}`);
  return node;
}

export function confirmDialog(
  dialog: HTMLDialogElement,
  title: string,
  message: string,
  action: string,
): Promise<boolean> {
  dialog.innerHTML = `<form method="dialog"><h2 id="confirm-title">${escapeHtml(title)}</h2><p>${escapeHtml(message)}</p><div class="flex end"><button type="submit" autofocus value="cancel">Cancel</button><button type="submit" class="primary" value="yes">${escapeHtml(action)}</button></div></form>`;
  dialog.returnValue = "";
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.onclose = () => resolve(dialog.returnValue === "yes");
  });
}
