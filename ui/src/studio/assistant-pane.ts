// Scope: Render the Studio right-hand bundle discussion and optional server-model assistant pane.
// Excludes: Admin inference credential setup belongs to admin/admin and bundle diffs belong to studio/bundle-view.

import type { BundleDetail } from "../transport/schemas";
import { escapeHtml, formatStamp } from "../shell/dom";

export interface AssistantPaneCallbacks {
  onSendDiscussion: (body: string, contextRef?: string) => Promise<void>;
  onAskModel: (prompt: string, contextRef?: string) => Promise<void>;
}

export function renderAssistantPane(
  container: HTMLElement,
  detail: BundleDetail | null,
  selectedNodeId: string | undefined,
  callbacks: AssistantPaneCallbacks,
  draftRef: { text: string },
): void {
  const pill = detail?.inference_configured
    ? `<span class="st-policy-pill st-policy-on">Server model</span>`
    : `<span class="st-policy-pill">Discussion</span>`;

  container.innerHTML = `<div class="st-pane-head"><span>Assistant</span>${pill}</div>
    <div class="st-msg-list" id="st-msg-list"></div>
    <form class="st-compose" id="st-assistant-form">
      <textarea id="st-assistant-input" rows="3" maxlength="4000" placeholder="${detail ? "Discuss this bundle or ask the server model…" : "Open or publish a bundle to start discussing…"}" ${detail ? "" : "disabled"}></textarea>
      <div class="st-compose-foot">
        <span class="st-compose-hint">${selectedNodeId ? `Context: ${escapeHtml(selectedNodeId)}` : "Shared thread"}</span>
        <div class="flex" style="gap:5px;">
          <button type="submit" class="secondary st-compact-btn" data-send="member" ${detail ? "" : "disabled"}>Send</button>
          <button type="submit" class="primary st-compact-btn" data-send="ai" ${detail && detail.inference_configured ? "" : "disabled"} title="${detail?.inference_configured ? "Ask the admin-configured model" : "Ask an administrator to enable web inference in Admin"}">Ask AI</button>
        </div>
      </div>
    </form>`;

  const list = container.querySelector<HTMLElement>("#st-msg-list");
  if (list) {
    if (!detail) {
      list.innerHTML = `<div class="st-msg"><div class="st-msg-role">Nexus Studio</div>Drop files into the center card to publish a shared bundle. Teammates watching the bundle appear in its title bar and can propose forked patches or discuss here.</div>`;
    } else if (detail.messages.length === 0) {
      list.innerHTML = `<div class="st-msg"><div class="st-msg-role">Nexus Studio</div>No discussion yet on <strong>${escapeHtml(detail.name)}</strong>. Post a note for teammates${detail.inference_configured ? " or click Ask AI to review a revision with the server model." : "."}</div>`;
    } else {
      list.innerHTML = detail.messages
        .map((m) => {
          const cls =
            m.role === "assistant" ? "st-msg st-msg-ai" : "st-msg st-msg-member";
          const roleTag =
            m.role === "assistant"
              ? `Assistant${m.model ? " · " + escapeHtml(m.model) : ""}`
              : escapeHtml(m.author_name);
          const ctxTag = m.context_ref
            ? ` · ${escapeHtml(m.context_ref)}`
            : "";
          return `<div class="${cls}"><div class="st-msg-role">${roleTag}${ctxTag} <time>${formatStamp(m.created)}</time></div><div class="st-msg-body">${escapeHtml(m.body)}</div></div>`;
        })
        .join("");
      list.scrollTop = list.scrollHeight;
    }
  }

  const input = container.querySelector<HTMLTextAreaElement>(
    "#st-assistant-input",
  );
  const form = container.querySelector<HTMLFormElement>("#st-assistant-form");
  if (!input || !form || !detail) return;

  input.value = draftRef.text;
  input.oninput = () => {
    draftRef.text = input.value;
  };
  input.onkeydown = (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      form.requestSubmit(
        form.querySelector<HTMLButtonElement>('[data-send="member"]') ??
          undefined,
      );
    }
  };

  form.onsubmit = async (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    const mode = event.submitter?.getAttribute("data-send") ?? "member";
    const buttons = form.querySelectorAll<HTMLButtonElement>("button");
    buttons.forEach((b) => (b.disabled = true));
    input.readOnly = true;
    try {
      if (mode === "ai") {
        await callbacks.onAskModel(text, selectedNodeId);
      } else {
        await callbacks.onSendDiscussion(text, selectedNodeId);
      }
      draftRef.text = "";
      input.value = "";
    } finally {
      input.readOnly = false;
      buttons.forEach((b) => {
        if (b.dataset.send === "ai") b.disabled = !detail.inference_configured;
        else b.disabled = false;
      });
      input.focus();
    }
  };
}
