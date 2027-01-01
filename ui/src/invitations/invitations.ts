// Scope: Render the Invitations page, invitation history rows, and single-use manual invitation link modal.
// Excludes: SMTP sender configuration belongs to invitations/mail and API transport belongs to transport/client.

import type { Inbox, ManualInvite } from "../transport/schemas";
import { copyText } from "../shell/clipboard";
import { escapeHtml } from "../shell/dom";
import { icon } from "../shell/icons";
import { renderSenderCard } from "./mail";

const STATUS_LABELS: Record<Inbox["items"][number]["status"], string> = {
  manual: "Link created",
  sent: "Submitted to mail server",
  sending: "Sending",
  accepted: "Accepted",
  failed: "Failed",
  expired: "Expired",
  revoked: "Revoked",
};

const formatWhen = (stamp: string): string => new Date(stamp).toLocaleString();

export function renderInvitationRows(inbox: Inbox, isAdmin: boolean): string {
  return (
    inbox.items
      .map((item) => {
        const open =
          item.status === "manual" ||
          item.status === "sent" ||
          item.status === "sending";
        return `<article class="invite-row">
   <div><b>${escapeHtml(item.email)}</b><small>By ${escapeHtml(item.sender)} · ${formatWhen(item.created)}</small></div>
   <div><span class="badge ${item.status}">${STATUS_LABELS[item.status]}</span>
   <small>${item.finished ? formatWhen(item.finished) : (item.status === "expired" ? "Expired " : "Expires ") + formatWhen(item.expires)}</small>
   ${item.failure ? `<small class="problem">${item.status === "failed" ? "" : "Previous attempt · "}${escapeHtml(item.failure)}</small>` : ""}</div>
   <div class="flex wrap end">${open ? `<button type="button" data-invite="revoke" data-id="${item.id}" class="danger">Revoke</button>` : ""}
   ${item.status !== "accepted" && item.status !== "sending" ? `<button type="button" data-invite="again" data-id="${item.id}" class="secondary">Invite again</button>` : ""}
   ${isAdmin ? `<button type="button" data-invite="dismiss" data-id="${item.id}" aria-label="Dismiss ${escapeHtml(item.email)}" title="Dismiss">${icon("close")}</button>` : ""}</div>
 </article>`;
      })
      .join("") || '<div class="empty">No invitations yet.</div>'
  );
}

export function renderInvitationsView(
  inbox: Inbox,
  isAdmin: boolean,
  demo: boolean,
  ready: boolean,
): string {
  const automatic = inbox.smtp && !demo;
  return `<div class="page-title"><div><div class="eyebrow">${isAdmin ? "Administration" : "Operator"}</div><h1>Invitations</h1></div>
 <button type="button" class="secondary" id="refresh">${icon("refresh")} Refresh</button></div>
 <section class="panel block">
 <h2>Invite by email</h2>
 <p>Each link lasts 24 hours and works once. Sign-in must verify the invited email address for automatic approval. A new invitation replaces your earlier link for that address.</p>
 ${
   !ready
     ? '<a class="secondary" data-nav="admin" href="/admin">Set up a sign-in provider</a>'
     : `<form id="invite" class="flex wrap">
 <label class="grow">Recipient<input type="email" required name="email" autocomplete="off" maxlength="254" placeholder="colleague@example.org"></label>
 <button type="submit" class="primary">${demo ? "Create test link" : automatic ? "Send invitation" : "Prepare email"}</button>
 ${automatic ? '<button type="submit" class="secondary" name="manual">Prepare manually</button>' : ""}
 </form>
 <small>${demo ? "Local preview only. No email will be sent." : automatic ? "Submission means the mail server accepted the message. Inbox delivery is not confirmed." : "Open a prepared draft in your email app and press Send, or copy the private link. Nexus cannot track delivery from your email app."}</small>`
 }
 </section>
 ${isAdmin ? `<div class="history">${renderSenderCard(inbox, demo)}</div>` : ""}
 <section class="panel history">
 <div class="tools"><h2>${isAdmin ? "All invitations" : "Your invitations"}</h2>
 ${isAdmin ? '<button type="button" class="danger" data-invite="clear">Clear all</button>' : ""}</div>
 <div id="invite-rows">${renderInvitationRows(inbox, isAdmin)}</div>
 </section>`;
}

export function showManualInviteModal(
  result: ManualInvite,
  email: string,
  demo: boolean,
): void {
  const modal = document.createElement("dialog");
  modal.setAttribute("aria-label", "Private invitation");
  const href =
    "mailto:" +
    encodeURIComponent(email).replace("%40", "@") +
    "?subject=Invitation%20to%20Runvil%20Nexus&body=" +
    encodeURIComponent(result.body);
  modal.innerHTML = `<h2>${demo ? "Test invitation" : "Invitation ready"}</h2>
 <p>${escapeHtml(email)} · 24 hours</p>
 <p>${demo ? "Open the link in a private window and simulate a verified address." : "Open your email app and press Send. You can also copy the link and send it yourself."} This link is shown only once.</p>
 <label>Private link<input readonly value="${escapeHtml(result.url)}"></label>
 <div class="flex wrap actions">${demo ? "" : `<a class="draft" href="${escapeHtml(href)}">Open email app ↗</a>`}<button type="button" class="secondary">Copy link</button><form method="dialog"><button type="submit" class="primary">Done</button></form></div>`;
  document.body.append(modal);
  const copyButton = modal.querySelector<HTMLButtonElement>("button");
  const input = modal.querySelector<HTMLInputElement>("input");
  if (copyButton) {
    copyButton.onclick = async () => {
      const copied = await copyText(result.url, input);
      copyButton.textContent = copied ? "Copied" : "Copy selection";
    };
  }
  modal.onclose = () => modal.remove();
  modal.showModal();
}
