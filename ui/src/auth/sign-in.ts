// Scope: Render the sign-in entrance view, provider connect buttons, and auth callback error notices.
// Excludes: OAuth redirect HTTP calls belong to transport/client and routing belongs to app.

import type { Account, Session } from "../transport/schemas";
import { escapeHtml } from "../shell/dom";
import { icon, logos, PROVIDER_CHOICES, providerLabel } from "../shell/icons";

export const ADMIN_LINK_COMMAND =
  "<code>docker compose exec nexus nexus admin-link</code>";

export function renderProviderButtons(
  session: Session,
  account?: Account,
): string {
  if (!session.configured || (session.demo && account && !account.admin)) {
    return "";
  }
  return PROVIDER_CHOICES.filter((slug) => session.available.includes(slug))
    .map((slug) => {
      const connected = account?.providers.includes(slug) ?? false;
      const prefix = connected
        ? "Connected to"
        : account
          ? "Connect"
          : "Continue with";
      return `<button type="button" class="provider" data-connection="${slug}" ${connected ? "disabled" : ""}>${logos[slug] ?? ""}<span>${prefix} ${escapeHtml(providerLabel(slug))}</span></button>`;
    })
    .join("");
}

export function renderSignInView(
  session: Session,
  page: string,
  operatorToken: string | null,
  inviteToken: string | null,
): string {
  const admin = operatorToken !== null;
  const first = !session.claimed;
  const local = session.local;
  const external =
    inviteToken && session.demo ? "" : renderProviderButtons(session);
  const invited = inviteToken !== null;
  const closed = session.registration === "closed";
  const title = invited
    ? "Accept your invitation"
    : page === "join" && !closed
      ? "Join " + escapeHtml(session.site)
      : "Sign in to " + escapeHtml(session.site);
  const welcome = invited
    ? "Use a provider that verifies the invited email address. The one-time link expires after 24 hours."
    : closed
      ? "New accounts require an invitation. Existing members can sign in below."
      : session.registration === "automatic"
        ? "Sign in to join. New accounts are approved automatically unless they need an identity check."
        : "First sign-in creates a request for approval. Returning members can use the same button.";

  let body = "";
  if (admin) {
    body = `<h1>${first ? "Set up your Nexus" : "Administrator sign-in"}</h1>
      <p>${first ? "Create the administrator for this installation." : "Continue as the server operator."} Only continue if you requested this link at the server console.</p>
      <button type="button" id="claim" class="primary wide">${first ? "Create administrator" : "Continue as administrator"}</button>`;
  } else if (first) {
    body = `<h1>Welcome to Runvil Nexus</h1><p>Waiting for the server operator to finish setup.</p>
      ${local ? `<div class="hint"><b>Running locally?</b> In the Nexus directory, run ${ADMIN_LINK_COMMAND} Open the private link it prints within ten minutes.</div>` : ""}
      <button type="button" class="secondary" id="refresh">${icon("refresh")} Check again</button>`;
  } else {
    body = `<h1>${title}</h1><p>${welcome}</p>
      ${external ? `<div class="stack">${external}</div><p class="caption">${session.demo ? "For linked administrator accounts only." : escapeHtml(location.host)}</p>` : ""}
      ${invited ? '<button type="button" id="cancel-invite">Leave invitation</button>' : ""}
      ${
        session.demo
          ? `<form id="local" class="stack left">
        <div class="eyebrow">Local testing only</div>
        <label>Display name<input name="name" required maxlength="80" placeholder="Alex Morgan"></label>
        <label>Test email<input type="email" name="email" required maxlength="254" placeholder="alex@example.test"></label>
        <label class="check"><input name="verified" type="checkbox">Simulate a verified address</label>
        <button type="submit" class="primary">Register or return locally</button>
        <small>Anyone on this computer can reopen a test account with its email. Use sample data only.</small>
      </form>`
          : ""
      }
      ${!session.demo && !external ? '<p>Registration is waiting for the administrator to enable a sign-in provider.</p><button type="button" id="refresh" class="secondary">Check again</button>' : ""}
      ${local ? `<details><summary>Administrator sign-in</summary>Run this command and open the one-time link.${ADMIN_LINK_COMMAND}</details>` : ""}`;
  }

  return `<main tabindex="-1" class="entrance"><section class="panel entrance-box"><img width="1280" height="322" class="hero" src="/hero.jpg" alt=""><div class="center">${body}</div></section></main>`;
}

export function authFailureMessage(code: string): string {
  switch (code) {
    case "transfer":
      return "Transfer failed. Sign in again as administrator and verify the exact pending login.";
    case "closed":
      return "Registration is invitation only. Ask an operator for a link.";
    case "mismatch":
      return "Email mismatch. Reopen the invitation with an account that verifies the invited address.";
    case "expired":
      return "This invitation is expired, revoked or already used. Request a new link.";
    case "conflict":
      return "This account needs administrator review. Contact your Nexus administrator.";
    case "manifest":
      return "GitHub setup failed or expired. Try again from Admin.";
    case "unlinked":
      return "This login is not linked to the administrator. Sign in with a console link first.";
    case "declined":
      return "Your registration was declined. Contact the administrator to request another review.";
    case "disabled":
      return "This account was decommissioned.";
    case "linked":
      return "Login already in use. For your own pending request, use Transfer login in People.";
    default:
      return "Sign-in was canceled or could not be verified.";
  }
}
