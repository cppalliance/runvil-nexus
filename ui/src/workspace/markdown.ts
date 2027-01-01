// Scope: Render safe Markdown HTML (no raw HTML, safe external links, alt text for images) and workspace route helpers.
// Excludes: Draft editing belongs to workspace/draft and discussion state belongs to workspace/conversation.

import MarkdownIt from "markdown-it";
import { escapeHtml } from "../shell/dom";

const md = new MarkdownIt({ html: false });
md.renderer.rules.image = (tokens, i): string =>
  escapeHtml(tokens[i]?.content ?? "");
md.renderer.rules.link_open = (tokens, i): string => {
  const href = tokens[i]?.attrGet("href") ?? "";
  return /^https?:\/\//i.test(href)
    ? `<a href="${escapeHtml(href)}" target="_blank" rel="noreferrer noopener">`
    : "<a>";
};

export function renderMarkdown(body: string): string {
  return md.render(body);
}

export function threadRoute(key: number): string {
  return key < 0 ? "review/" + String(-key) : "inbox/" + String(key);
}

export function navLink(path: string, label: string, cls = ""): string {
  return `<a data-nav="${path}" href="/${path}" class="${cls}">${label}</a>`;
}

export function workButton(
  action: string,
  title: string,
  cls = "secondary",
): string {
  return `<button type="button" data-work="${action}" class="${cls}">${title}</button>`;
}
