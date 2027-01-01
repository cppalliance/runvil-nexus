// Scope: Render the Administration page with registration policies, approved domains, providers, and audit log.
// Excludes: Individual OAuth provider setup modals belong to admin/provider-setup and SMTP setup belongs to invitations/mail.

import type {
  Inbox,
  InferenceSettings,
  Person,
  Session,
  Settings,
} from "../transport/schemas";
import { renderInvitationRows } from "../invitations/invitations";
import { renderSenderCard } from "../invitations/mail";
import { REGISTRATION_POLICIES } from "../people/directory";
import { escapeHtml } from "../shell/dom";
import { icon, logos, PROVIDER_CHOICES, providerLabel } from "../shell/icons";

export function renderAdminView(
  session: Session,
  settings: Settings,
  people: readonly Person[],
  inbox: Inbox,
  inference: InferenceSettings | null,
): string {
  const pendingCount = people.filter((p) => p.status === "pending").length;
  return `<div class="page-title"><div><div class="eyebrow">${escapeHtml(session.site)}</div><h1>Administration</h1></div>
    <a class="secondary" data-nav="people" href="/people" data-pending="yes">Review pending (<span id="review-total">${pendingCount}</span>)</a></div>
    <div class="two"><div class="columns">
    <section class="panel block"><h2>Registration</h2>
    <form id="registration">
    ${Object.entries(REGISTRATION_POLICIES)
      .map(
        ([slug, [title, detail]]) =>
          `<label class="policy"><input name="policy" type="radio" value="${slug}" ${session.registration === slug ? "checked" : ""}><span><b>${title}</b><small>${detail}</small></span></label>`,
      )
      .join("")}
    <button type="submit" class="primary">Save policy</button></form>
    <a class="secondary wide" data-nav="invitations" href="/invitations">${icon("invitations")} Manage invitations · ${inbox.items.length}</a>
    </section>
    <section class="panel block"><h2>Approved domains</h2>
    ${session.registration !== "review" ? "<small>These rules apply in review mode only.</small>" : ""}
    <p>Everyone signs in to create an account. A verified email matching a rule skips review. Repeat addresses still need review.</p>
    <p id="domain-help">Use <b class="mono">cppalliance.org</b> for that domain alone or <b class="mono">*.cppalliance.org</b> for all its subdomains. Add both to cover both.</p>
    <form class="flex wrap" id="domain"><label class="sr-only" for="domain-name">Domain or wildcard</label><input id="domain-name" class="grow" name="domain" required maxlength="253" placeholder="Domain or *.domain" aria-describedby="domain-help" autocapitalize="none" spellcheck="false"><button type="submit" class="primary">Add domain</button></form>
    ${settings.domains.map((d) => `<div class="setting"><div><b class="mono">${escapeHtml(d)}</b><small>${d.startsWith("*.") ? "Subdomains only · all levels" : "Exact domain only"}</small></div><button type="button" class="danger" aria-label="Remove ${escapeHtml(d)}" data-remove="${escapeHtml(d)}">Remove</button></div>`).join("") || "<small>No approved domains.</small>"}
    </section>
    ${renderSenderCard(inbox, session.demo)}
    <section class="panel block"><h2>Web inference</h2>
    <p>Optional server-side OpenAI-compatible model for Studio web members. Disabled by default; API keys are stored encrypted outside PostgreSQL.</p>
    <form id="inference-form">
      <label class="check"><input type="checkbox" name="enabled" ${inference?.enabled ? "checked" : ""}> Allow server inference for web members</label>
      <label>Base URL<input name="base_url" required maxlength="256" placeholder="https://api.openai.com/v1" value="${escapeHtml(inference?.base_url ?? "https://api.openai.com/v1")}"></label>
      <label>Model<input name="model" required maxlength="120" placeholder="gpt-4o-mini" value="${escapeHtml(inference?.model ?? "gpt-4o-mini")}"></label>
      <label>API key${inference?.configured ? " (leave blank to keep saved key)" : ""}<input type="password" name="api_key" autocomplete="new-password" placeholder="${inference?.configured ? "Saved" : "sk-..."}"></label>
      <label>Daily requests per member<input type="number" name="daily_limit" min="1" max="5000" required value="${String(inference?.daily_limit ?? 50)}"></label>
      <div class="flex wrap">
        <button type="submit" class="primary">Save inference</button>
        ${inference?.configured ? '<button type="button" id="disconnect-inference" class="danger">Disconnect</button>' : ""}
      </div>
    </form></section>
    <section class="panel block"><h2>Installation</h2><dl><dt>Address</dt><dd>${escapeHtml(settings.origin)}</dd><dt>Version</dt><dd>${escapeHtml(settings.version)}</dd><dt>Database</dt><dd class="ok">Connected</dd><dt>Registration</dt><dd>${session.demo ? "Local testing" : session.configured ? "External sign-in" : "Offline"}</dd></dl></section>
    </div><section class="panel block"><h2>Sign-in providers</h2><p>${settings.broker ? "These connections are managed by the configured broker." : session.demo ? "Each provider connects directly to this Nexus. In local test mode, only the administrator can link a real login." : "Register each service for this Nexus. Save the credentials here, then connect your own account."}</p>
      ${PROVIDER_CHOICES.map((slug) => {
        const available = settings.registered.includes(slug) || settings.broker;
        const enabled = available && session.providers.includes(slug);
        const blocked = session.local && slug === "apple" && !settings.broker;
        const linked = session.user?.providers.includes(slug) ?? false;
        const detail = blocked
          ? "Requires HTTPS domain"
          : !available
            ? "Not set up"
            : !enabled
              ? "Disabled"
              : linked
                ? "Connected to your account"
                : settings.broker
                  ? "Managed externally"
                  : "Credentials saved";
        const name = escapeHtml(providerLabel(slug));
        return `<div class="setting provider-row">
          <span class="flex">${logos[slug] ?? ""}<span>${name}<small>${detail}</small></span></span>
          <div class="flex wrap end">
          ${enabled && !linked ? `<button type="button" class="primary" data-connection="${slug}">Connect</button>` : ""}
          ${!settings.broker ? `<button type="button" class="secondary" aria-label="${available ? "Edit" : "Set up"} ${name}" data-setup="${slug}">${available ? "Edit" : "Set up"}</button>` : ""}
          ${available ? `<button type="button" role="switch" aria-label="${name} sign-in" aria-checked="${String(enabled)}" data-provider="${slug}" class="switch">${enabled ? "On" : "Off"}</button>` : ""}</div></div>`;
      }).join("")}
    </section></div>
    <section class="panel history"><div class="tools"><h2>Invitations</h2><div class="flex wrap"><button type="button" data-invite="clear" class="danger">Clear all</button><a data-nav="invitations" href="/invitations" class="secondary">Invite by email</a></div></div>
    <div id="invite-rows">${renderInvitationRows(inbox, true)}</div></section>
    <section class="panel block history"><div class="flex between"><h2>Recent activity</h2><button type="button" id="refresh">${icon("refresh")} Refresh</button></div>
     ${settings.events.map((a) => `<div class="event"><time>${escapeHtml(new Date(a.date).toLocaleString())}</time><b>${escapeHtml(a.actor)}</b><span>${escapeHtml(a.action)} · ${escapeHtml(a.detail)}</span></div>`).join("")}
    </section>`;
}
