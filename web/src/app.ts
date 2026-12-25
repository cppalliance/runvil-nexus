import { workspace, inWorkspace } from "./workspace";
let current: ReturnType<typeof workspace> | undefined;
import {
  api,
  type Account,
  type Inbox,
  type Person,
  type Session,
  type Settings,
} from "./api";
import { invitations, invitationRows, showLink } from "./invitations";
import { senderCard, setupMail } from "./mail";
import { setup } from "./setup";
import { icon, logos } from "./icons";

const app = document.querySelector<HTMLElement>("#app")!;
const notice = document.querySelector<HTMLElement>("#notice")!;
const dialog = document.querySelector<HTMLDialogElement>("#confirm")!;
let inbox: Inbox;
const names: Record<string, string> = {
  github: "GitHub",
  "google-oauth2": "Google",
  apple: "Apple",
  windowslive: "Microsoft",
  facebook: "Facebook",
  operator: "Server console",
  local: "Local test",
};
const choices = Object.keys(logos);
const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
const label = (s: string) => esc(names[s] ?? s);
const date = (s: string) =>
  new Date(s).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
const el = <T extends HTMLElement = HTMLElement>(s: string) =>
  document.querySelector<T>(s)!;
const initial = new URL(location.href);
let invite = new URLSearchParams(initial.hash.slice(1)).get("invite");
let token = new URLSearchParams(initial.hash.slice(1)).get("operator");
if (token !== null) invite = null;
const failure = initial.searchParams.get("error");
history.replaceState({}, "", location.pathname);
let session: Session,
  page = location.pathname.slice(1),
  people: Person[] = [],
  settings: Settings;
let filter = "all",
  search = "",
  avatarData: string | undefined,
  timer: number,
  epoch = 0;
let theme =
  localStorage.getItem("nexus-theme") ??
  (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
document.documentElement.dataset.theme = theme;

function notify(text: string) {
  notice.textContent = text;
  notice.hidden = false;
  clearTimeout(timer);
  timer = window.setTimeout(() => (notice.hidden = true), 5500);
}
function avatar(p: Pick<Person, "name" | "avatar">) {
  const initials = p.name
    .trim()
    .split(/\s+/u)
    .slice(0, 2)
    .map((n) => Array.from(n)[0])
    .join("")
    .toUpperCase();
  return `<span class="avatar"><span>${esc(initials)}</span>${p.avatar ? `<img width="41" height="41" loading="lazy" referrerpolicy="no-referrer" alt="" src="${esc(p.avatar)}">` : ""}</span>`;
}
document.addEventListener(
  "error",
  (e) => {
    if (e.target instanceof HTMLImageElement && e.target.closest(".avatar"))
      e.target.remove();
  },
  true,
);
function brand() {
  const p = session.user;
  return `<header><div class="bar">
    <a class="wordmark" href="/" aria-label="Runvil Nexus home"><i></i>runvil <span>/</span> <b>nexus</b></a>
    <a class="docs-home" href="/docs/">Docs</a>
    <div class="grow"></div>
    <span class="hostname">${esc(location.host)}</span>
    <button class="square" id="theme" aria-label="Switch to ${theme === "dark" ? "light" : "dark"} mode">${icon(theme === "dark" ? "sun" : "moon")}</button>
    ${p ? `<a class="me" data-nav="account" href="/account" aria-label="My account">${avatar(p)}<span>${esc(p.name)}</span></a><button class="square" id="out" title="Sign out" aria-label="Sign out">${icon("exit")}</button>` : ""}
    </div></header>`;
}
function providers(p?: Account) {
  if (!session.configured || (session.demo && p && !p.admin)) return "";
  return choices
    .filter((k) => session.available.includes(k))
    .map((k) => {
      const connected = p?.providers.includes(k);
      return `<button class="provider" data-connection="${k}" ${connected ? "disabled" : ""}>${logos[k]}<span>${connected ? "Connected to" : p ? "Connect" : "Continue with"} ${label(k)}</span></button>`;
    })
    .join("");
}
const command = "<code>docker compose exec nexus nexus admin-link</code>";
function signIn() {
  const admin = token !== null;
  const first = !session.claimed;
  const local = session.local;
  const external = invite && session.demo ? "" : providers();
  const invited = invite !== null;
  const closed = session.registration === "closed";
  const title = invited
    ? "Accept your invitation"
    : page === "join" && !closed
      ? "Join " + esc(session.site)
      : "Sign in to " + esc(session.site);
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
      <button id="claim" class="primary wide">${first ? "Create administrator" : "Continue as administrator"}</button>`;
  } else if (first) {
    body = `<h1>Welcome to Runvil Nexus</h1><p>Waiting for the server operator to finish setup.</p>
      ${local ? `<div class="hint"><b>Running locally?</b> In the Nexus directory, run ${command} Open the private link it prints within ten minutes.</div>` : ""}
      <button class="secondary" id="refresh">${icon("refresh")} Check again</button>`;
  } else {
    body = `<h1>${title}</h1><p>${welcome}</p>
      ${external ? `<div class="stack">${external}</div><p class="caption">${session.demo ? "For linked administrator accounts only." : esc(location.host)}</p>` : ""}
      ${invited ? '<button id="cancel-invite">Leave invitation</button>' : ""}
      ${
        session.demo
          ? `<form id="local" class="stack left">
        <div class="eyebrow">Local testing only</div>
        <label>Display name<input name="name" required maxlength="80" placeholder="Alex Morgan"></label>
        <label>Test email<input type="email" name="email" required maxlength="254" placeholder="alex@example.test"></label>
        <label class="check"><input name="verified" type="checkbox">Simulate a verified address</label>
        <button class="primary">Register or return locally</button>
        <small>Anyone on this computer can reopen a test account with its email. Use sample data only.</small>
      </form>`
          : ""
      }
      ${!session.demo && !external ? '<p>Registration is waiting for the administrator to enable a sign-in provider.</p><button id="refresh" class="secondary">Check again</button>' : ""}
      ${local ? `<details><summary>Administrator sign-in</summary>Run this command and open the one-time link.${command}</details>` : ""}`;
  }
  return `<main tabindex="-1" class="entrance"><section class="panel entrance-box"><img width="1280" height="322" class="hero" src="/hero.jpg" alt=""><div class="center">${body}</div></section></main>`;
}
function account(p: Account) {
  return `<div class="page-title"><div><div class="eyebrow">${esc(session.site)}</div>${p.status === "pending" ? "<strong>My account</strong>" : "<h1>My account</h1>"}</div>
      <button class="secondary" data-logout>${icon("exit")} Sign out</button></div>
    <div class="two"><section class="panel block"><h2>Profile</h2>
      <form id="profile">
        <div class="portrait" id="portrait">${avatar(p)}</div>
        <div class="flex wrap"><label class="file secondary">Choose photo<input type="file" id="image" accept="image/jpeg,image/png,image/webp"></label>
        ${p.picture ? '<button type="button" id="reset-photo">Use provider photo</button>' : ""}
        <button type="button" id="initials">Use initials</button></div>
        <small>JPEG, PNG or WebP · Up to 5 MB</small>
        <label>Display name<input required name="name" maxlength="80" value="${esc(p.name)}"></label>
        <button class="primary">Save profile</button>
      </form></section>
    <section class="panel block"><h2>Sign-in &amp; access</h2>
      <dl><dt>Role</dt><dd>${p.admin ? "Administrator" : p.status === "pending" ? "Awaiting approval" : p.operator ? "Operator" : "Member"}</dd>
      <dt>Account</dt><dd>${esc(p.email ?? (p.admin ? "Server operator" : "No email supplied"))}</dd>
      <dt>Connected</dt><dd>${p.providers.map(label).join(", ")}</dd></dl>
      ${p.status === "active" && providers(p) ? `<p>Connect within ten minutes of signing in. A provider photo appears automatically unless you uploaded a photo.</p><div class="stack">${providers(p)}</div>` : ""}
      ${p.admin ? '<a class="secondary" data-nav="admin" href="/admin">Set up sign-in providers</a>' : ""}
      ${session.local && p.admin ? `<div class="hint">To return after signing out, generate a fresh link.${command}</div>` : ""}
    </section></div>`;
}
const policies: Record<Session["registration"], [string, string]> = {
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
function group(u: Person) {
  return u.status === "disabled" && u.admission === "Declined"
    ? "declined"
    : u.status;
}
function signup() {
  if (!session.demo && !session.configured)
    return `<section class="panel signup block flex between wrap"><div><h2>Registration is offline</h2><small>Enable a sign-in provider to accept requests.</small></div><a class="primary" data-nav="admin" href="/admin">Set up registration</a></section>`;
  return `<section class="panel signup flex between wrap"><div><b>${policies[session.registration][0]}</b>
 ${session.registration !== "closed" ? `<label class="sr-only" for="join-url">Public registration link</label><input readonly id="join-url" value="${esc(location.origin)}/join">` : ""}</div>
 <div class="flex wrap">${session.registration !== "closed" ? `<button id="copy-join" class="secondary">${icon("copy")} Copy signup link</button>` : ""}
 <a class="primary" data-nav="invitations" href="/invitations">${icon("invitations")} Invite by email</a></div></section>`;
}
function directory(p: Account) {
  const tabs = [
    ["all", "All"],
    ["pending", "Pending"],
    ["active", "Active"],
    ["declined", "Declined"],
    ["disabled", "Removed"],
  ];
  return `<div class="page-title"><div><div class="eyebrow">${esc(session.site)}</div><h1>People</h1></div>
    <button class="secondary" id="refresh">${icon("refresh")} Refresh</button></div>
    ${p.admin ? signup() : ""}
    <div class="panel"><div class="tools"><div class="tabs">${p.admin ? tabs.map(([s, t]) => `<button data-filter="${s}" aria-pressed="${s === filter}">${t} <b>${people.filter((u) => s === "all" || group(u) === s).length}</b></button>`).join("") : `<h2>Members · ${people.length}</h2>`}</div>
    <label class="search">${icon("search")}<input id="query" type="search" aria-label="Find people" value="${esc(search)}" placeholder="Find people"></label></div>
    <div id="list"></div></div>`;
}
const actions: Record<string, string> = {
  approve: "Approve",
  reject: "Decline",
  disable: "Remove",
  grant: "Grant operator access to",
  revoke: "Revoke operator access for",
  restore: "Restore for review",
};
function transferButtons(u: Person): string {
  const admin = session.user;
  if (!admin?.admin || session.demo || u.status !== "pending") return "";
  return (u.providers ?? [])
    .filter(
      (k) =>
        choices.includes(k) &&
        session.available.includes(k) &&
        !admin.providers.includes(k),
    )
    .map(
      (k) =>
        `<button class="secondary" data-transfer="${esc(k)}" data-id="${u.id}">Transfer ${label(k)} login</button>`,
    )
    .join("");
}
function rows() {
  const admin = session.user!.admin;
  const visible = people.filter(
    (u) =>
      (filter === "all" || filter === group(u)) &&
      [u.name, u.email, ...(u.providers || []).map((k) => names[k])]
        .join(" ")
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  el("#list").innerHTML =
    visible
      .map((u) => {
        const buttons =
          u.admin || !admin
            ? []
            : u.status === "pending"
              ? ["approve", "reject"]
              : u.status === "active"
                ? ["disable"]
                : ["restore"];
        return `<article class="person">
      <div class="identity">${avatar(u)}<div><b>${esc(u.name)}</b>
      <small>${admin ? esc(u.email ?? u.providers?.map((k) => names[k]).join(", ")) : "Joined " + date(u.joined)}</small>
      ${admin && u.email ? `<small>${u.verified ? "Verified" : "Unverified"} · ${u.providers?.map(label).join(", ")}</small>` : ""}</div></div>
      <div><span class="badge ${u.status}">${u.admin ? "Administrator" : u.status === "active" ? (u.operator ? "Operator" : "Active") : u.status === "pending" ? "Pending" : group(u) === "declined" ? "Declined" : "Removed"}</span>
      ${
        admin
          ? `<small>${esc(u.admission)} · ${date(u.decided || u.joined)}</small>
      ${admin && !u.admin && u.status === "active" ? `<label class="check role"><input type="checkbox" data-role="${u.id}" aria-label="Operator for ${esc(u.name)}" ${u.operator ? "checked" : ""}> Operator</label>` : ""}`
          : ""
      }</div>
      <div class="flex wrap end">${u.status === "active" && u.id !== session.user?.id ? `<a data-nav="inbox/${u.id}" href="/inbox/${u.id}" class="secondary">Message</a>` : ""}${buttons.map((a) => `<button class="${a === "approve" ? "primary" : a === "disable" || a === "reject" ? "danger" : "secondary"}" data-action="${a}" data-id="${u.id}" aria-label="${actions[a]} ${esc(u.name)}">${icon(a === "approve" ? "check" : a === "restore" ? "restore" : "close")}${actions[a]}</button>`).join("")}${transferButtons(u)}</div>
    </article>`;
      })
      .join("") || '<div class="empty">No people match this view.</div>';
}
function adminPage() {
  return `<div class="page-title"><div><div class="eyebrow">${esc(session.site)}</div><h1>Administration</h1></div>
    <a class="secondary" data-nav="people" href="/people" data-pending="yes">Review pending (<span id="review-total">${people.filter((p) => p.status === "pending").length}</span>)</a></div>
    <div class="two"><div class="columns">
    <section class="panel block"><h2>Registration</h2>
    <form id="registration">
    ${Object.entries(policies)
      .map(
        ([k, [title, detail]]) =>
          `<label class="policy"><input name="policy" type="radio" value="${k}" ${session.registration === k ? "checked" : ""}><span><b>${title}</b><small>${detail}</small></span></label>`,
      )
      .join("")}
    <button class="primary">Save policy</button></form>
    <a class="secondary wide" data-nav="invitations" href="/invitations">${icon("invitations")} Manage invitations · ${inbox.items.length}</a>
    </section>
    <section class="panel block"><h2>Approved domains</h2>
    ${session.registration !== "review" ? "<small>These rules apply in review mode only.</small>" : ""}
    <p>Everyone signs in to create an account. A verified email matching a rule skips review. Repeat addresses still need review.</p>
    <p id="domain-help">Use <b class="mono">cppalliance.org</b> for that domain alone or <b class="mono">*.cppalliance.org</b> for all its subdomains. Add both to cover both.</p>
    <form class="flex wrap" id="domain"><label class="sr-only" for="domain-name">Domain or wildcard</label><input id="domain-name" class="grow" name="domain" required maxlength="253" placeholder="Domain or *.domain" aria-describedby="domain-help" autocapitalize="none" spellcheck="false"><button class="primary">Add domain</button></form>
    ${settings.domains.map((d) => `<div class="setting"><div><b class="mono">${esc(d)}</b><small>${d.startsWith("*.") ? "Subdomains only · all levels" : "Exact domain only"}</small></div><button class="danger" aria-label="Remove ${esc(d)}" data-remove="${esc(d)}">Remove</button></div>`).join("") || "<small>No approved domains.</small>"}
    </section>
    ${senderCard(inbox, session.demo)}
    <section class="panel block"><h2>Installation</h2><dl><dt>Address</dt><dd>${esc(settings.origin)}</dd><dt>Version</dt><dd>${esc(settings.version)}</dd><dt>Database</dt><dd class="ok">Connected</dd><dt>Registration</dt><dd>${session.demo ? "Local testing" : session.configured ? "External sign-in" : "Offline"}</dd></dl></section>
    </div><section class="panel block"><h2>Sign-in providers</h2><p>${settings.broker ? "These connections are managed by the configured broker." : session.demo ? "Each provider connects directly to this Nexus. In local test mode, only the administrator can link a real login." : "Register each service for this Nexus. Save the credentials here, then connect your own account."}</p>
      ${choices
        .map((k) => {
          const available = settings.registered.includes(k) || settings.broker;
          const enabled = available && session.providers.includes(k);
          const blocked = session.local && k === "apple" && !settings.broker;
          const linked = session.user!.providers.includes(k);
          return `<div class="setting provider-row">
          <span class="flex">${logos[k]}<span>${label(k)}<small>${blocked ? "Requires HTTPS domain" : !available ? "Not set up" : !enabled ? "Disabled" : linked ? "Connected to your account" : settings.broker ? "Managed externally" : "Credentials saved"}</small></span></span>
          <div class="flex wrap end">
          ${enabled && !linked ? `<button class="primary" data-connection="${k}">Connect</button>` : ""}
          ${!settings.broker ? `<button class="secondary" aria-label="${available ? "Edit" : "Set up"} ${label(k)}" data-setup="${k}">${available ? "Edit" : "Set up"}</button>` : ""}
          ${available ? `<button role="switch" aria-label="${label(k)} sign-in" aria-checked="${enabled}" data-provider="${k}" class="switch">${enabled ? "On" : "Off"}</button>` : ""}</div></div>`;
        })
        .join("")}
    </section></div>
    <section class="panel history"><div class="tools"><h2>Invitations</h2><div class="flex wrap"><button data-invite="clear" class="danger">Clear all</button><a data-nav="invitations" href="/invitations" class="secondary">Invite by email</a></div></div>
    <div id="invite-rows">${invitationRows(inbox, true)}</div></section>
    <section class="panel block history"><div class="flex between"><h2>Recent activity</h2><button id="refresh">${icon("refresh")} Refresh</button></div>
     ${settings.events.map((a) => `<div class="event"><time>${esc(new Date(a.date).toLocaleString())}</time><b>${esc(a.actor)}</b><span>${esc(a.action)} · ${esc(a.detail)}</span></div>`).join("")}
    </section>`;
}
async function navigate(target: string, push = true) {
  if (current && !(await current.leave())) return;
  const path = target === "home" ? "/" : "/" + target;
  if (push) history.pushState({}, "", path);
  page = target;
  await reload();
  app.querySelector("main")?.focus();
}
function draw() {
  if (current && notice.querySelector("button")) notice.hidden = true;
  current?.dispose();
  current = undefined;
  const p = session.user;
  const active = p?.status === "active" && invite === null && token === null;
  const pending =
    p && !active
      ? `<main tabindex="-1" class="content"><section class="panel block signup flex between wrap">
  <div><div class="eyebrow">Approval pending</div><h1>Your request is in</h1>
  <p>${esc(session.site)} will show your profile to an administrator. You can update it while you wait. This page checks for approval automatically.</p></div>
  <button id="refresh" class="secondary">${icon("refresh")} Check access</button></section>${account(p)}</main>`
      : "";
  const nav = active
    ? `<nav>${["home", "inbox", "people", ...(p.operator || p.admin ? ["invitations"] : []), "account", ...(p.admin ? ["admin"] : [])].map((k) => `<a data-nav="${k}" href="/${k === "home" ? "" : k}" aria-current="${page === k || (k === "inbox" && page.startsWith("inbox/")) ? "page" : "false"}">${icon(k)}${k === "home" ? "Home" : k === "inbox" ? 'Inbox <span class="count" id="unread"></span>' : k === "invitations" ? "Invites" : k === "admin" ? "Admin" : k === "account" ? "Account" : "People"}${k === "people" && p.admin ? `<span class="count" id="pending-count" aria-live="polite">${session.review?.pending || ""}</span>` : ""}</a>`).join("")}<small id="live-status"></small></nav>`
    : "";
  app.innerHTML =
    brand() +
    nav +
    (token !== null || invite !== null || !p
      ? signIn()
      : !active
        ? pending
        : `<main tabindex="-1" class="content">${session.demo ? '<div class="demo">Local testing · Test identities are simulated. Use sample data only.</div>' : ""}${page === "invitations" ? invitations(inbox, p.admin, session.demo, session.configured || session.demo) : page === "admin" ? adminPage() : page === "account" ? account(p) : inWorkspace(page) ? '<div id="workspace">Loading workspace…</div>' : directory(p)}</main>`);
  if (active) current = workspace(page, p.id, avatar, notify, navigate);
  if (document.querySelector("#list")) {
    rows();
    const query = el<HTMLInputElement>("#query");
    query.oninput = () => {
      search = query.value;
      rows();
    };
  }
}

async function reload() {
  const generation = ++epoch;
  const next = await api.session();
  if (generation !== epoch) return;
  if (session?.user?.id !== next.user?.id) {
    search = "";
    filter = "all";
  }
  session = next;
  avatarData = undefined;
  const p = next.user;
  const signedIn = p?.status === "active" && token === null && invite === null;
  if (!signedIn)
    page = invite !== null || (!p && page === "join" && !token) ? "join" : "";
  else if (
    (!inWorkspace(page) &&
      !["account", "people", "admin", "invitations"].includes(page)) ||
    (page === "invitations" && !p.admin && !p.operator) ||
    (page === "admin" && !p.admin)
  )
    page = "home";
  if (page === "invitations" || page === "admin") {
    const received = await api.inbox();
    if (generation !== epoch) return;
    inbox = received;
  }
  if (page === "people" || page === "admin") {
    const [directory, config] = await Promise.all([
      api.people(next.user?.admin === true),
      page === "admin" ? api.settings() : Promise.resolve(null),
    ]);
    if (generation !== epoch) return;
    people = directory;
    if (config) settings = config;
  }
  const path = page === "home" ? "/" : "/" + page;
  if (location.pathname !== path) history.replaceState({}, "", path);
  draw();
}
function ask(title: string, message: string, action: string): Promise<boolean> {
  dialog.innerHTML = `<form method="dialog"><h2 id="confirm-title">${esc(title)}</h2><p>${esc(message)}</p><div class="flex end"><button autofocus value="cancel">Cancel</button><button class="primary" value="yes">${esc(action)}</button></div></form>`;
  dialog.returnValue = "";
  dialog.showModal();
  return new Promise(
    (resolve) => (dialog.onclose = () => resolve(dialog.returnValue === "yes")),
  );
}
async function run(
  callback: () => Promise<void>,
  button?: HTMLButtonElement | null,
) {
  if (button?.disabled) return;
  if (button) button.disabled = true;
  try {
    await callback();
  } catch (error) {
    if (!session || app.querySelector(".loading"))
      app.innerHTML =
        '<main tabindex="-1" class="entrance"><section class="panel center"><h1>Could not open Nexus</h1><p>Check the connection and try again.</p><button class="secondary" id="refresh">Retry</button></section></main>';
    notify(error instanceof Error ? error.message : "Action failed.");
  } finally {
    if (button) button.disabled = false;
  }
}
async function save(path: string, data: unknown, message: string) {
  await api.post(path, data);
  await reload();
  notify(message);
}
async function launch(provider: string, link: boolean) {
  const r = await api.login(provider, {
    link,
    invite,
  });
  location.assign(r.url);
}
async function act(b: HTMLButtonElement | HTMLAnchorElement) {
  const d = b.dataset;
  if (b.id === "cancel-invite") {
    invite = null;
    await reload();
    return;
  }
  if (d.mail) {
    const p = session.user!;
    const suggestion =
      p.verified && p.email && !p.email.endsWith("@users.noreply.github.com")
        ? p.email
        : "";
    setupMail(
      d.mail,
      inbox,
      suggestion,
      (data) => api.post("/api/v1/admin/mail", data),
      () =>
        run(async () => {
          await reload();
          notify("Sender saved. Check the From inbox for your test message.");
        }),
    );
    return;
  }
  if (b.id === "test-mail") {
    await api.post("/api/v1/admin/mail/test", {});
    notify("Test submitted. Check the sender’s inbox.");
    return;
  }
  if (b.id === "disconnect-mail") {
    if (
      await ask(
        "Disconnect mail server?",
        "You can still send invitations manually.",
        "Disconnect",
      )
    )
      await save("/api/v1/admin/mail", null, "Mail server disconnected.");
    return;
  }
  if (d.invite) {
    const item = inbox.items.find((i) => i.id === Number(d.id));
    if (d.invite === "again") {
      if (page === "admin") {
        page = "invitations";
        history.pushState({}, "", "/invitations");
        await reload();
      }
      const field = el<HTMLInputElement>("#invite input");
      field.value = item!.email;
      field.focus();
      field.scrollIntoView({ block: "center" });
      return;
    }
    const clear = d.invite === "clear";
    const title = clear
      ? "Clear all invitations"
      : d.invite === "dismiss"
        ? "Dismiss invitation"
        : "Revoke invitation";
    if (
      await ask(
        title + "?",
        (clear ? "This removes all entries from the list." : item!.email) +
          " Unused links will stop working. Existing members keep access.",
        title,
      )
    ) {
      await save(
        "/api/v1/invitations/manage",
        { action: d.invite, id: item?.id },
        "Invitation list updated.",
      );
    }
    return;
  }
  if (b.id === "theme") {
    theme = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("nexus-theme", theme);
    b.innerHTML = icon(theme === "dark" ? "sun" : "moon");
    b.setAttribute(
      "aria-label",
      "Switch to " + (theme === "dark" ? "light" : "dark") + " mode",
    );
  } else if (b.id === "refresh") await reload();
  else if (b.id === "out" || b.hasAttribute("data-logout")) {
    if (current && !(await current.leave())) return;
    token = null;
    await save("/auth/logout", {}, "Signed out of Nexus.");
  } else if (b.id === "claim") {
    await api.post("/auth/operator", { token });
    token = null;
    page = "home";
    await reload();
  } else if (d.nav) {
    filter = d.pending ? "pending" : "all";
    search = "";
    await navigate(d.nav);
  } else if (d.setup) {
    const k = d.setup,
      name = names[k],
      logo = logos[k];
    if (!name || !logo) throw Error("Unknown sign-in provider.");
    setup({
      provider: k,
      name,
      logo,
      site: session.site,
      origin: settings.origin,
      local: session.local,
      replace: settings.registered.includes(k),
      connected: session.user!.providers.includes(k),
      save: async (data) => {
        await api.post("/api/v1/admin/providers/" + k, data);
      },
      manifest: api.manifest,
      finish: async (connect) => {
        await run(async () => {
          await reload();
          notify(names[k] + " credentials saved.");
          if (connect) await launch(k, true);
        });
      },
    });
  } else if (d.connection) {
    const link = !!session.user && invite === null;
    if (
      link &&
      !(await ask(
        "Connect " + names[d.connection] + "?",
        "This login will have all the permissions of your Nexus account. Only connect an account you control.",
        "Continue",
      ))
    )
      return;
    await launch(d.connection, link);
  } else if (d.filter) {
    filter = d.filter;
    document
      .querySelectorAll<HTMLButtonElement>("[data-filter]")
      .forEach((k) =>
        k.setAttribute("aria-pressed", String(k.dataset.filter === filter)),
      );
    rows();
  } else if (d.remove) {
    if (
      await ask(
        "Remove " + d.remove + "?",
        "Existing accounts keep their access. Future registrations will follow the remaining rules.",
        "Remove",
      )
    ) {
      await save(
        "/api/v1/admin",
        { kind: "domain", value: d.remove, enabled: false },
        "Domain removed.",
      );
    }
  } else if (d.provider) {
    const enabled = !session.providers.includes(d.provider);
    if (
      !enabled &&
      !(await ask(
        "Disable " + names[d.provider] + "?",
        "People who rely on this provider will be unable to sign in again until you enable it.",
        "Disable",
      ))
    )
      return;
    await save(
      "/api/v1/admin",
      { kind: "provider", value: d.provider, enabled },
      "Sign-in settings saved.",
    );
  } else if (b.id === "copy-join") {
    const url = location.origin + "/join";
    try {
      await navigator.clipboard.writeText(url);
      notify("Registration link copied.");
    } catch {
      el<HTMLInputElement>("#join-url").select();
      notify("Copy the selected registration link.");
    }
  } else if (d.transfer) {
    const u = people.find((p) => p.id === Number(d.id));
    const provider = d.transfer;
    if (!u?.revision || !u.providers?.includes(provider))
      throw Error("Refresh People and try again.");
    const name = names[provider];
    if (
      await ask(
        `Transfer ${name} login to administrator?`,
        `Only continue if this is your own ${name} account. Sign in with the login used by ${u.name} (#${u.id}). It will grant full administrator access. Pending sessions will end. ${u.providers.length === 1 ? "The pending profile will be deleted." : "Other logins will remain pending."} Your administrator profile stays unchanged.`,
        `Verify with ${name}`,
      )
    ) {
      const result = await api.login(provider, {
        link: true,
        invite: null,
        transfer: { id: u.id, revision: u.revision },
      });
      location.assign(result.url);
    }
  } else if (d.action) {
    await decide(d.action, Number(d.id));
  } else if (b.id === "reset-photo" || b.id === "initials") {
    avatarData = b.id === "initials" ? "initials" : "";
    el("#portrait").innerHTML = avatar({
      ...session.user!,
      avatar: avatarData ? null : (session.user!.picture ?? null),
    });
    el<HTMLInputElement>("#image").value = "";
  }
}
async function decline(u: Person): Promise<void> {
  dialog.innerHTML = `<form method="dialog">
    <h2 id="confirm-title">Decline ${esc(u.name)}?</h2>
    <p>${esc(u.email || "Account #" + u.id)} · Both options end all sessions and record the decision in Recent activity.</p>
    <label class="policy"><input type="radio" name="decision" value="reject" checked>
      <span><b>Keep blocked</b><small>Keep a tombstone and block these logins until you restore the account for review.</small></span></label>
    <label class="policy"><input type="radio" name="decision" value="reject_delete">
      <span><b>Delete permanently</b><small>Erase the profile and release all linked logins. They can register again under current rules. This cannot be undone.</small></span></label>
    <div class="flex end actions"><button autofocus value="cancel">Cancel</button><button class="danger secondary" value="yes">Decline and block</button></div>
  </form>`;
  const form = dialog.querySelector("form")!;
  const submit = form.querySelector<HTMLButtonElement>('button[value="yes"]')!;
  const deleting = () =>
    form.querySelector<HTMLInputElement>('[value="reject_delete"]')!.checked;
  form.onchange = () => {
    submit.textContent = deleting()
      ? "Decline and delete"
      : "Decline and block";
  };
  dialog.returnValue = "";
  dialog.showModal();
  await new Promise<void>((resolve) => {
    dialog.onclose = () => resolve();
  });
  if (dialog.returnValue !== "yes") return;
  const erase = deleting();
  await save(
    "/api/v1/admin/users/" + u.id,
    { action: erase ? "reject_delete" : "reject", revision: u.revision },
    erase
      ? "Request declined and account deleted."
      : "Request declined and login blocked.",
  );
}

async function decide(action: string, id: number) {
  const u = people.find((p) => p.id === id);
  if (u && action === "reject") return decline(u);
  const reason: Record<string, string> = {
    grant:
      "This member can invite people who will be approved after verifying the invited address. Only administrators manage accounts and settings.",
    revoke:
      "This removes invitation permission and revokes their unused invitations.",
    disable:
      "All sessions will end. Linked logins will be blocked. The account record will remain.",
    approve: "This person will be able to see the member directory.",
    restore: "The account will be pending until you approve it.",
  };
  const title = actions[action];
  if (!u || !title || !reason[action]) throw Error("Unknown member or action.");
  if (
    await ask(
      title + " " + u.name + "?",
      (u.email || "Account #" + id) + " · " + reason[action],
      action === "grant"
        ? "Grant permission"
        : action === "revoke"
          ? "Revoke permission"
          : title,
    )
  ) {
    await save(
      "/api/v1/admin/users/" + id,
      { action: action, revision: u.revision },
      u.name +
        " · " +
        (
          {
            grant: "Operator granted",
            revoke: "Operator revoked",
            approve: "Approved",
            disable: "Access removed",
            restore: "Returned to pending",
          } as Record<string, string>
        )[action],
    );
  }
}
app.addEventListener("click", (e) => {
  if (!(e.target instanceof Element)) return;
  const link = e.target.closest<HTMLAnchorElement>("a[data-nav]");
  if (link) {
    if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    void run(() => act(link));
    return;
  }
  const b = e.target.closest("button");
  if (b && (b.type !== "submit" || !b.form)) void run(() => act(b), b);
});
app.addEventListener("submit", (e) => {
  e.preventDefault();
  const f = e.target;
  if (!(f instanceof HTMLFormElement)) return;
  const values = new FormData(f);
  void run(async () => {
    if (f.id === "invite") {
      const email = String(values.get("email")).trim();
      const manual =
        session.demo ||
        !inbox.smtp ||
        e.submitter?.getAttribute("name") === "manual";
      if (
        !manual &&
        !(await ask(
          "Send invitation?",
          email + " will receive a 24-hour link for automatic approval.",
          "Send invitation",
        ))
      )
        return;
      const result = await api.invite({
        email,
        manual,
      });
      if (result.status === "manual") showLink(result, email, session.demo);
      await reload();
      if (result.status !== "manual")
        notify(
          result.status === "sent"
            ? "Submitted to mail server."
            : "Submission failed. See invitation history.",
        );
    } else if (f.id === "registration") {
      const value = values.get("policy");
      if (value !== "closed" && value !== "automatic" && value !== "review")
        throw Error("Invalid registration policy.");
      if (
        value !== session.registration &&
        (await ask(
          "Change registration?",
          policies[value][1] + " Existing accounts stay unchanged.",
          "Save policy",
        ))
      )
        await save(
          "/api/v1/admin",
          { kind: "registration", enabled: true, value },
          "Registration policy saved.",
        );
    } else if (f.id === "domain") {
      const value = String(values.get("domain")).trim().toLowerCase();
      if (settings.domains.includes(value))
        throw new Error("That domain rule is already listed.");
      const scope = value.startsWith("*.")
        ? `All subdomains of ${value.slice(2)} at every level will qualify. The parent domain needs a separate rule.`
        : "Only this exact domain will qualify. Subdomains need a separate rule.";
      const effect =
        session.registration === "review"
          ? "This applies to new registrations with verified email addresses."
          : "This rule will take effect in review mode.";
      if (
        await ask(
          "Approve new users at " + value + "?",
          scope + " " + effect,
          "Add domain",
        )
      ) {
        await save(
          "/api/v1/admin",
          { kind: "domain", value, enabled: true },
          "Domain added.",
        );
      }
    } else if (f.id === "local") {
      await api.post("/auth/local", {
        name: values.get("name"),
        email: values.get("email"),
        verified: values.has("verified"),
        invite,
      });
      invite = null;
      await reload();
    } else if (f.id === "profile") {
      await save(
        "/api/v1/me",
        { name: values.get("name"), avatar: avatarData },
        "Profile saved.",
      );
    }
  }, f.querySelector<HTMLButtonElement>("button:not([type=button])"));
});
app.addEventListener("change", (e) => {
  const input = e.target;
  if (!(input instanceof HTMLInputElement)) return;
  if (input.dataset.role) {
    const grant = input.checked;
    input.checked = !grant;
    void run(() =>
      decide(grant ? "grant" : "revoke", Number(input.dataset.role)),
    );
    return;
  }
  const file = input.files?.[0];
  if (input.id !== "image" || !file) return;
  void run(async () => {
    if (
      file.size > 5 * 1024 * 1024 ||
      !["image/jpeg", "image/png", "image/webp"].includes(file.type)
    )
      throw new Error("Choose a JPEG, PNG or WebP up to 5 MB.");
    const image = await createImageBitmap(file);
    const side = Math.min(image.width, image.height);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 192;
    canvas
      .getContext("2d")!
      .drawImage(
        image,
        (image.width - side) / 2,
        (image.height - side) / 2,
        side,
        side,
        0,
        0,
        192,
        192,
      );
    image.close();
    if (!input.isConnected) return;
    avatarData = canvas.toDataURL("image/jpeg", 0.88);
    el("#portrait").innerHTML = avatar({
      ...session.user!,
      avatar: avatarData,
    });
  }, input.form?.querySelector("button.primary"));
});
window.addEventListener("popstate", () => {
  void run(async () => {
    const previous = page;
    try {
      await navigate(location.pathname.slice(1) || "home", false);
    } finally {
      if (page === previous)
        history.replaceState(
          {},
          "",
          previous === "home" ? "/" : "/" + previous,
        );
    }
  });
});
window.addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});
let polling = false;
async function poll() {
  if (
    polling ||
    document.hidden ||
    document.querySelector("dialog[open]") ||
    !session?.user ||
    token ||
    invite
  )
    return;
  const current = epoch;
  polling = true;
  try {
    const next = await api.session();
    if (current !== epoch || document.querySelector("dialog[open]")) return;
    if (
      next.user?.id !== session.user.id ||
      next.user.status !== session.user.status ||
      next.user.operator !== session.user.operator ||
      next.user.admin !== session.user.admin
    ) {
      await reload();
      return;
    }
    if (next.review && next.review.revision !== session.review?.revision) {
      if (page === "people" || page === "admin") {
        const changed = await api.people(next.user?.admin === true);
        if (current !== epoch || document.querySelector("dialog[open]")) return;
        people = changed;
        document
          .querySelectorAll<HTMLButtonElement>("[data-filter]")
          .forEach((b) => {
            b.querySelector("b")!.textContent = String(
              people.filter(
                (u) =>
                  b.dataset.filter === "all" || group(u) === b.dataset.filter,
              ).length,
            );
          });
        if (page === "people") rows();
      }
      session.review = next.review;
      const pending = next.review.pending;
      const count = document.querySelector("#pending-count");
      if (count) count.textContent = pending ? String(pending) : "";
      const total = document.querySelector("#review-total");
      if (total) total.textContent = String(pending);
    }
    if (page === "admin" || page === "invitations") {
      const result = await api.inbox();
      if (current !== epoch || document.querySelector("dialog[open]")) return;
      if (JSON.stringify(result.items) !== JSON.stringify(inbox.items)) {
        inbox.items = result.items;
        el("#invite-rows").innerHTML = invitationRows(
          inbox,
          session.user.admin,
        );
      }
    }
  } catch {
    /* Retry when the connection returns. */
  } finally {
    polling = false;
  }
}
window.setInterval(poll, 15000);
document.addEventListener("visibilitychange", poll);
window.addEventListener("hashchange", () => {
  if (location.hash.startsWith("#invite=")) location.reload();
});
void run(reload);
if (initial.searchParams.get("created") === "github")
  notify("GitHub credentials saved. Choose Connect to link your account.");
if (initial.searchParams.get("transferred") === "1")
  notify(
    "Login transferred. You can now sign in as administrator with that provider.",
  );
if (failure === "transfer")
  notify(
    "Transfer failed. Sign in again as administrator and verify the exact pending login.",
  );
else if (failure)
  notify(
    failure === "closed"
      ? "Registration is invitation only. Ask an operator for a link."
      : failure === "mismatch"
        ? "Email mismatch. Reopen the invitation with an account that verifies the invited address."
        : failure === "expired"
          ? "This invitation is expired, revoked or already used. Request a new link."
          : failure === "conflict"
            ? "This account needs administrator review. Contact your Nexus administrator."
            : failure === "manifest"
              ? "GitHub setup failed or expired. Try again from Admin."
              : failure === "unlinked"
                ? "This login is not linked to the administrator. Sign in with a console link first."
                : failure === "declined"
                  ? "Your registration was declined. Contact the administrator to request another review."
                  : failure === "disabled"
                    ? "This account was decommissioned."
                    : failure === "linked"
                      ? "Login already in use. For your own pending request, use Transfer login in People."
                      : "Sign-in was canceled or could not be verified.",
  );
