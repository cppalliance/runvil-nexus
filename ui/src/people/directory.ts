// Scope: Render the People directory, status tabs, search filtering, and signup summary banner.
// Excludes: Confirmation dialogs and member-action mutations belong to people/decisions.

import type { Account, Person, Session } from "../transport/schemas";
import { renderAvatar } from "../shell/avatar";
import { escapeHtml, formatDate } from "../shell/dom";
import { icon, PROVIDER_CHOICES, providerLabel } from "../shell/icons";
import { MEMBER_ACTIONS } from "./decisions";

export const REGISTRATION_POLICIES: Record<
  Session["registration"],
  readonly [string, string]
> = {
  closed: [
    "Invitation only",
    "New accounts need a valid invitation. Domain rules are paused.",
  ],
  review: [
    "Review registrations",
    "Anyone can request access. Verified addresses on approved domains can join immediately.",
  ],
  automatic: [
    "Automatic approval",
    "Anyone who signs in can join immediately. Repeated verified addresses still require review.",
  ],
};

export function personGroup(person: Person): string {
  return person.status === "disabled" && person.admission === "Declined"
    ? "declined"
    : person.status;
}

function renderSignupBanner(session: Session): string {
  if (!session.demo && !session.configured) {
    return `<section class="panel signup block flex between wrap"><div><h2>Registration is offline</h2><small>Enable a sign-in provider to accept requests.</small></div><a class="primary" data-nav="admin" href="/admin">Set up registration</a></section>`;
  }
  const policyTitle = REGISTRATION_POLICIES[session.registration][0];
  return `<section class="panel signup flex between wrap"><div><b>${policyTitle}</b>
 ${session.registration !== "closed" ? `<label class="sr-only" for="join-url">Public registration link</label><input readonly id="join-url" value="${escapeHtml(location.origin)}/join">` : ""}</div>
 <div class="flex wrap">${session.registration !== "closed" ? `<button type="button" id="copy-join" class="secondary">${icon("copy")} Copy signup link</button>` : ""}
 <a class="primary" data-nav="invitations" href="/invitations">${icon("invitations")} Invite by email</a></div></section>`;
}

export function renderDirectoryView(
  session: Session,
  account: Account,
  people: readonly Person[],
  filter: string,
  search: string,
): string {
  const tabs: ReadonlyArray<readonly [string, string]> = [
    ["all", "All"],
    ["pending", "Pending"],
    ["active", "Active"],
    ["declined", "Declined"],
    ["disabled", "Removed"],
  ];
  return `<div class="page-title"><div><div class="eyebrow">${escapeHtml(session.site)}</div><h1>People</h1></div>
    <button type="button" class="secondary" id="refresh">${icon("refresh")} Refresh</button></div>
    ${account.admin ? renderSignupBanner(session) : ""}
    <div class="panel"><div class="tools"><div class="tabs">${
      account.admin
        ? tabs
            .map(
              ([slug, label]) =>
                `<button type="button" data-filter="${slug}" aria-pressed="${String(slug === filter)}">${label} <b>${people.filter((u) => slug === "all" || personGroup(u) === slug).length}</b></button>`,
            )
            .join("")
        : `<h2>Members · ${people.length}</h2>`
    }</div>
    <label class="search">${icon("search")}<input id="query" type="search" aria-label="Find people" value="${escapeHtml(search)}" placeholder="Find people"></label></div>
    <div id="list"></div></div>`;
}

function renderTransferButtons(session: Session, person: Person): string {
  const admin = session.user;
  if (!admin?.admin || session.demo || person.status !== "pending") return "";
  return (person.providers ?? [])
    .filter(
      (slug) =>
        PROVIDER_CHOICES.includes(slug) &&
        session.available.includes(slug) &&
        !admin.providers.includes(slug),
    )
    .map(
      (slug) =>
        `<button type="button" class="secondary" data-transfer="${escapeHtml(slug)}" data-id="${person.id}">Transfer ${escapeHtml(providerLabel(slug))} login</button>`,
    )
    .join("");
}

export function renderDirectoryRows(
  session: Session,
  people: readonly Person[],
  filter: string,
  search: string,
): string {
  const isAdmin = session.user?.admin === true;
  const query = search.toLowerCase();
  const visible = people.filter(
    (u) =>
      (filter === "all" || filter === personGroup(u)) &&
      [
        u.name,
        u.email,
        ...(u.providers ?? []).map((slug) => providerLabel(slug)),
      ]
        .join(" ")
        .toLowerCase()
        .includes(query),
  );

  return (
    visible
      .map((u) => {
        const buttons =
          u.admin || !isAdmin
            ? []
            : u.status === "pending"
              ? ["approve", "reject"]
              : u.status === "active"
                ? ["disable"]
                : ["restore"];
        const badgeLabel = u.admin
          ? "Administrator"
          : u.status === "active"
            ? u.operator
              ? "Operator"
              : "Active"
            : u.status === "pending"
              ? "Pending"
              : personGroup(u) === "declined"
                ? "Declined"
                : "Removed";
        return `<article class="person">
      <div class="identity">${renderAvatar(u)}<div><b>${escapeHtml(u.name)}</b>
      <small>${isAdmin ? escapeHtml(u.email ?? u.providers?.map((slug) => providerLabel(slug)).join(", ")) : "Joined " + formatDate(u.joined)}</small>
      ${isAdmin && u.email ? `<small>${u.verified ? "Verified" : "Unverified"} · ${u.providers?.map((slug) => escapeHtml(providerLabel(slug))).join(", ")}</small>` : ""}</div></div>
      <div><span class="badge ${u.status}">${badgeLabel}</span>
      ${
        isAdmin
          ? `<small>${escapeHtml(u.admission)} · ${formatDate(u.decided || u.joined)}</small>
      ${!u.admin && u.status === "active" ? `<label class="check role"><input type="checkbox" data-role="${u.id}" aria-label="Operator for ${escapeHtml(u.name)}" ${u.operator ? "checked" : ""}> Operator</label>` : ""}`
          : ""
      }</div>
      <div class="flex wrap end">${u.status === "active" && u.id !== session.user?.id ? `<a data-nav="inbox/${u.id}" href="/inbox/${u.id}" class="secondary">Message</a>` : ""}${buttons
        .map((action) => {
          const title = MEMBER_ACTIONS[action] ?? action;
          const cls =
            action === "approve"
              ? "primary"
              : action === "disable" || action === "reject"
                ? "danger"
                : "secondary";
          const glyph =
            action === "approve"
              ? "check"
              : action === "restore"
                ? "restore"
                : "close";
          return `<button type="button" class="${cls}" data-action="${action}" data-id="${u.id}" aria-label="${title} ${escapeHtml(u.name)}">${icon(glyph)}${title}</button>`;
        })
        .join("")}${renderTransferButtons(session, u)}</div>
    </article>`;
      })
      .join("") || '<div class="empty">No people match this view.</div>'
  );
}
