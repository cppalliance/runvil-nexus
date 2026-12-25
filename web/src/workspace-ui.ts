import MarkdownIt from "markdown-it";
import type { Member } from "./workspace-api";

export const escapeHtml = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
const md = new MarkdownIt({ html: false });
md.renderer.rules.image = (tokens, i) => escapeHtml(tokens[i]?.content);
md.renderer.rules.link_open = (tokens, i) => {
  const href = tokens[i]?.attrGet("href") ?? "";
  return /^https?:\/\//i.test(href)
    ? `<a href="${escapeHtml(href)}" target="_blank" rel="noreferrer noopener">`
    : "<a>";
};
export const markdown = (body: string) => md.render(body);
export const stamp = (date: string) =>
  new Date(date).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
export const route = (key: number) =>
  key < 0 ? "review/" + -key : "inbox/" + key;
export const link = (path: string, label: string, cls = "") =>
  `<a data-nav="${path}" href="/${path}" class="${cls}">${label}</a>`;
export const button = (action: string, title: string, cls = "secondary") =>
  `<button type="button" data-work="${action}" class="${cls}">${title}</button>`;
export type Ui = {
  me: number;
  members: () => Member[];
  portrait: (id: number) => string;
  notify: (text: string) => void;
  go: (path: string) => Promise<void>;
  signal: AbortSignal;
};

export function modal(
  title: string,
  body: string,
  submit: string,
  signal: AbortSignal,
  commit: (data: FormData) => Promise<void>,
) {
  if (signal.aborted) return;
  const dialog = document.createElement("dialog");
  dialog.className = "workspace-modal";
  dialog.setAttribute("aria-label", title);
  dialog.innerHTML = `<form><h2>${escapeHtml(title)}</h2>${body}<p role="alert"></p><div class="flex between"><button type="button" class="secondary">Cancel</button><button class="primary">${escapeHtml(submit)}</button></div></form>`;
  document.body.append(dialog);
  const close = () => dialog.close();
  signal.addEventListener("abort", close);
  dialog.onclose = () => {
    signal.removeEventListener("abort", close);
    dialog.remove();
  };
  dialog.querySelector<HTMLButtonElement>('button[type="button"]')!.onclick =
    close;
  const form = dialog.querySelector("form")!;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector<HTMLButtonElement>(".primary")!;
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      await commit(new FormData(form));
      close();
    } catch (err) {
      dialog.querySelector('[role="alert"]')!.textContent =
        err instanceof Error ? err.message : "Please retry.";
    } finally {
      btn.disabled = false;
    }
  };
  dialog.showModal();
}
export function importFile(
  ui: Ui,
  save: (name: string, body: string) => Promise<{ id: number }>,
  name: string,
  body: string,
) {
  modal(
    "New Markdown file",
    `<label>Filename<input name="name" value="${escapeHtml(name)}" required autofocus></label><p>Only you can see this file until you share a snapshot.</p>`,
    "Create file",
    ui.signal,
    async (data) => {
      const file = await save(String(data.get("name")).trim(), body);
      await ui.go("file/" + file.id);
    },
  );
}
