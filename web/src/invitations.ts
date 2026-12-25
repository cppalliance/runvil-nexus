import { icon } from "./icons";
export interface Invitation {
  id: number;
  email: string;
  sender: string;
  created: string;
  expires: string;
  finished: string | null;
  status:
    | "manual"
    | "sent"
    | "sending"
    | "accepted"
    | "failed"
    | "expired"
    | "revoked";
  failure: string | null;
}
export interface Inbox {
  items: Invitation[];
  smtp: boolean;
  from?: string;
}
export interface Issued {
  id: number;
  status: "manual" | "sent" | "failed";
  url: string;
  body: string;
}
const labels = {
  manual: "Link created",
  sent: "Submitted to mail server",
  sending: "Sending",
  accepted: "Accepted",
  failed: "Failed",
  expired: "Expired",
  revoked: "Revoked",
};
const when = (stamp: string) => new Date(stamp).toLocaleString();
const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");

export function invitationRows(inbox: Inbox, admin: boolean) {
  return (
    inbox.items
      .map((item) => {
        const open = ["manual", "sent", "sending"].includes(item.status);
        return `<article class="invite-row">
   <div><b>${esc(item.email)}</b><small>By ${esc(item.sender)} · ${when(item.created)}</small></div>
   <div><span class="badge ${item.status}">${labels[item.status]}</span>
   <small>${item.finished ? when(item.finished) : (item.status === "expired" ? "Expired " : "Expires ") + when(item.expires)}</small>
   ${item.failure ? `<small class="problem">${item.status === "failed" ? "" : "Previous attempt · "}${esc(item.failure)}</small>` : ""}</div>
   <div class="flex wrap end">${open ? `<button data-invite="revoke" data-id="${item.id}" class="danger">Revoke</button>` : ""}
   ${item.status !== "accepted" && item.status !== "sending" ? `<button data-invite="again" data-id="${item.id}" class="secondary">Invite again</button>` : ""}
   ${admin ? `<button data-invite="dismiss" data-id="${item.id}" aria-label="Dismiss ${esc(item.email)}" title="Dismiss">${icon("close")}</button>` : ""}</div>
 </article>`;
      })
      .join("") || '<div class="empty">No invitations yet.</div>'
  );
}
export function invitations(
  inbox: Inbox,
  admin: boolean,
  demo: boolean,
  ready: boolean,
) {
  const automatic = inbox.smtp && !demo;
  return `<div class="page-title"><div><div class="eyebrow">${admin ? "Administration" : "Operator"}</div><h1>Invitations</h1></div>
 <button class="secondary" id="refresh">${icon("refresh")} Refresh</button></div>
 <section class="panel block">
 <h2>Invite by email</h2>
 <p>Each link lasts 24 hours and works once. Sign-in must verify the invited email address for automatic approval. A new invitation replaces your earlier link for that address.</p>
 ${
   !ready
     ? '<button class="secondary" data-nav="admin">Set up a sign-in provider</button>'
     : `<form id="invite" class="flex wrap">
 <label class="grow">Recipient<input type="email" required name="email" autocomplete="off" maxlength="254" placeholder="colleague@example.org"></label>
 <button class="primary">${demo ? "Create test link" : automatic ? "Send invitation" : "Prepare email"}</button>
 ${automatic ? '<button class="secondary" name="manual">Prepare manually</button>' : ""}
 </form>
 <small>${demo ? "Local preview only. No email will be sent." : automatic ? "Submission means the mail server accepted the message. Inbox delivery is not confirmed." : "Open a prepared draft in your email app and press Send, or copy the private link. Nexus cannot track delivery from your email app."}</small>`
 }
 ${
   admin && !demo
     ? `<details><summary>${inbox.from ? "Sending from " + esc(inbox.from) : "Set up automatic email"}</summary>
 <p>Use your mail provider’s SMTP credentials. Nexus checks the encrypted connection before saving. For Amazon SES in Ohio use email-smtp.us-east-2.amazonaws.com and a verified sender.</p>
 <form id="mail" autocomplete="off">
 <label>Sender email<input type="email" required name="from" value="${esc(inbox.from || "")}"></label>
 <label>SMTP host<input name="host" required placeholder="smtp.example.org"></label>
 <label>Connection<select name="port"><option value="465">TLS · 465</option><option value="587">STARTTLS · 587</option></select></label>
 <label>SMTP username<input name="username" required></label>
 <label>SMTP password<input type="password" name="password" required autocomplete="new-password"></label>
 <div class="flex wrap"><button class="primary">Test and save</button>${inbox.smtp ? '<button class="danger" id="disconnect-mail" type="button">Disconnect</button>' : ""}</div></form></details>`
     : ""
 }
 </section>
 <section class="panel history">
 <div class="tools"><h2>${admin ? "All invitations" : "Your invitations"}</h2>
 ${admin ? '<button class="danger" data-invite="clear">Clear all</button>' : ""}</div>
 <div id="invite-rows">${invitationRows(inbox, admin)}</div>
 </section>`;
}
export function showLink(result: Issued, email: string, demo: boolean) {
  const modal = document.createElement("dialog");
  modal.setAttribute("aria-label", "Private invitation");
  const href =
    "mailto:" +
    encodeURIComponent(email).replace("%40", "@") +
    "?subject=Invitation%20to%20Runvil%20Nexus&body=" +
    encodeURIComponent(result.body);
  modal.innerHTML = `<h2>${demo ? "Test invitation" : "Invitation ready"}</h2>
 <p>${esc(email)} · 24 hours</p>
 <p>${demo ? "Open the link in a private window and simulate a verified address." : "Open your email app and press Send. You can also copy the link and send it yourself."} This link is shown only once.</p>
 <label>Private link<input readonly value="${esc(result.url)}"></label>
 <div class="flex wrap actions">${demo ? "" : `<a class="draft" href="${esc(href)}">Open email app ↗</a>`}<button class="secondary">Copy link</button><form method="dialog"><button class="primary">Done</button></form></div>`;
  document.body.append(modal);
  const copy = modal.querySelector("button")!;
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(result.url);
      copy.textContent = "Copied";
    } catch {
      modal.querySelector("input")!.select();
      copy.textContent = "Copy selection";
    }
  };
  modal.onclose = () => modal.remove();
  modal.showModal();
}
