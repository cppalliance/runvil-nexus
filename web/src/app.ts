const app = document.querySelector<HTMLElement>("#app")!;
const notice = document.querySelector<HTMLElement>("#notice")!;
const dialog = document.querySelector<HTMLDialogElement>("#confirm")!;
type Person = {
  id: number;
  name: string;
  email: string | null;
  verified: boolean;
  avatar: string | null;
  picture?: string | null;
  admin: boolean;
  providers: string[];
  status: "active" | "pending" | "disabled";
  joined: string;
  admission: string;
  seen: string;
};
type Session = {
  user: Person | null;
  site: string;
  local: boolean;
  demo: boolean;
  claimed: boolean;
  configured: boolean;
  available: string[];
  providers: string[];
};
type Settings = {
  registered: string[];
  broker: boolean;
  domains: string[];
  events: { actor: string; action: string; detail: string; date: string }[];
  origin: string;
  version: string;
};

import { setup } from "./setup";
import { icon, logos } from "./icons";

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
let token = new URLSearchParams(initial.hash.slice(1)).get("operator");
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
async function api<T>(path: string, data?: unknown): Promise<T> {
  const r = await fetch(
    path,
    data === undefined
      ? { cache: "no-store" }
      : {
          method: "POST",
          headers: {
            "X-Nexus-Request": "1",
            "Content-Type": "application/json",
          },
          body: JSON.stringify(data),
        },
  );
  const response = r.headers.get("content-type")?.includes("application/json")
    ? await r.json()
    : null;
  if (!r.ok)
    throw new Error(
      response?.error ?? "Request failed. Refresh and try again.",
    );
  return response;
}
function avatar(p: Person) {
  const initials = p.name
    .trim()
    .split(/\s+/u)
    .slice(0, 2)
    .map((n) => Array.from(n)[0])
    .join("")
    .toUpperCase();
  return `<span class="avatar"><span>${esc(initials)}</span>${p.avatar ? `<img referrerpolicy="no-referrer" alt="" src="${esc(p.avatar)}">` : ""}</span>`;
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
  return `<header><div class="top">
    <div class="brand"><i></i>runvil <span>/</span> <strong>nexus</strong></div>
    <div class="grow"></div>
    <span class="hostname">${esc(location.host)}</span>
    <button class="square" id="theme" aria-label="Switch to ${theme === "dark" ? "light" : "dark"} mode">${icon(theme === "dark" ? "sun" : "moon")}</button>
    ${p ? `<button class="me" data-nav="account" aria-label="My account">${avatar(p)}<span>${esc(p.name)}</span></button><button class="square" id="out" title="Sign out" aria-label="Sign out">${icon("exit")}</button>` : ""}
    </div></header>`;
}
function providers(p?: Person) {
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
  const external = providers();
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
    body = `<h1>Sign in to Runvil Nexus</h1><p>${esc(session.site)} · ${esc(location.hostname)}</p>
      ${external ? `<div class="stack">${external}</div><p class="caption">${session.demo ? "For linked administrator accounts only." : "Your first sign-in requests access. Return with the same provider."}</p>` : ""}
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
      ${!session.demo && !external ? "<p>Sign-in is unavailable. Contact the server operator.</p>" : ""}
      ${local ? `<details><summary>Administrator sign-in</summary>Run this command and open the one-time link.${command}</details>` : ""}`;
  }
  return `<main class="entrance"><section class="panel entrance-box"><img class="hero" src="/hero.jpg" alt=""><div class="center">${body}</div></section></main>`;
}
function account(p: Person) {
  return `<div class="page-title"><div><div class="eyebrow">${esc(session.site)}</div><h1>My account</h1></div>
      <button class="secondary" data-logout>${icon("exit")} Sign out</button></div>
    <div class="two"><section class="panel block"><h2>Profile</h2>
      <form id="profile">
        <div class="portrait" id="portrait">${avatar(p)}</div>
        <div class="flex wrap"><label class="file secondary">Choose photo<input type="file" id="image" accept="image/jpeg,image/png,image/webp"></label>
        <button type="button" id="reset-photo">${p.picture ? "Use provider photo" : "Use initials"}</button></div>
        <small>Square crop · JPEG, PNG or WebP · Up to 5 MB</small>
        <label>Display name<input required name="name" maxlength="80" value="${esc(p.name)}"></label>
        <button class="primary">Save profile</button>
      </form></section>
    <section class="panel block"><h2>Sign-in &amp; access</h2>
      <dl><dt>Role</dt><dd>${p.admin ? "Administrator" : "Member"}</dd>
      <dt>Account</dt><dd>${esc(p.email ?? (p.admin ? "Server operator" : "No email supplied"))}</dd>
      <dt>Connected</dt><dd>${p.providers.map(label).join(", ")}</dd></dl>
      ${providers(p) ? `<p>Connect within ten minutes of signing in. A provider photo appears automatically unless you uploaded a photo.</p><div class="stack">${providers(p)}</div>` : ""}
      ${p.admin ? '<button class="secondary" data-nav="admin">Set up sign-in providers</button>' : ""}
      ${session.local && p.admin ? `<div class="hint">To return after signing out, generate a fresh link.${command}</div>` : ""}
    </section></div>`;
}
function directory(p: Person) {
  const tabs = [
    ["all", "All"],
    ["pending", "Pending"],
    ["active", "Active"],
    ["disabled", "Decommissioned"],
  ];
  return `<div class="page-title"><div><div class="eyebrow">${esc(session.site)}</div><h1>People</h1></div>
    <button class="secondary" id="refresh">${icon("refresh")} Refresh</button></div>
    <div class="panel"><div class="tools"><div class="tabs">${p.admin ? tabs.map(([s, t]) => `<button data-filter="${s}" aria-pressed="${s === filter}">${t} <b>${people.filter((u) => s === "all" || u.status === s).length}</b></button>`).join("") : `<h2>Members · ${people.length}</h2>`}</div>
    <label class="search">${icon("search")}<input id="query" type="search" aria-label="Find people" value="${esc(search)}" placeholder="Find people"></label></div>
    <div id="list"></div></div>`;
}
const actions: Record<string, string> = {
  approve: "Approve",
  reject: "Decline",
  disable: "Decommission",
  restore: "Restore for review",
};
function rows() {
  const admin = session.user!.admin;
  const visible = people.filter(
    (u) =>
      (filter === "all" || filter === u.status) &&
      [u.name, u.email].join(" ").toLowerCase().includes(search.toLowerCase()),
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
      <small>${admin ? esc(u.email ?? u.providers.map((k) => names[k]).join(", ")) : "Joined " + date(u.joined)}</small>
      ${admin && u.email ? `<small>${u.verified ? "Verified" : "Unverified"} · ${u.providers.map(label).join(", ")}</small>` : ""}</div></div>
      <div><span class="badge ${u.status}">${u.admin ? "Administrator" : u.status === "active" ? "Active" : u.status === "pending" ? "Pending" : "Decommissioned"}</span>
      ${admin ? `<small>${esc(u.admission)} · ${date(u.joined)}</small>` : ""}</div>
      <div class="flex wrap end">${buttons.map((a) => `<button class="${a === "approve" ? "primary" : a === "disable" || a === "reject" ? "danger" : "secondary"}" data-action="${a}" data-id="${u.id}">${actions[a]}</button>`).join("")}</div>
    </article>`;
      })
      .join("") || '<div class="empty">No people match this view.</div>';
}
function adminPage() {
  return `<div class="page-title"><div><div class="eyebrow">${esc(session.site)}</div><h1>Administration</h1></div>
    <button class="secondary" data-nav="people" data-pending="yes">Review pending (${people.filter((p) => p.status === "pending").length})</button></div>
    <div class="two"><div class="columns">
    <section class="panel block"><h2>Automatic approval</h2>
    <p>New accounts with a verified address at an exact domain join immediately. Repeat addresses need review. Changes apply to future registrations.</p>
    <form class="flex wrap" id="domain"><input class="grow" name="domain" required maxlength="253" placeholder="cppalliance.org" aria-label="Domain"><button class="primary">Add domain</button></form>
    ${settings.domains.map((d) => `<div class="setting"><span class="mono">${esc(d)}</span><button class="danger" data-remove="${esc(d)}">Remove</button></div>`).join("") || "<small>No domains added. Review each request manually.</small>"}
    </section>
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
    <section class="panel block history"><div class="flex between"><h2>Recent activity</h2><button id="refresh">${icon("refresh")} Refresh</button></div>
     ${settings.events.map((a) => `<div class="event"><time>${esc(new Date(a.date).toLocaleString())}</time><b>${esc(a.actor)}</b><span>${esc(a.action)} · ${esc(a.detail)}</span></div>`).join("")}
    </section>`;
}
function draw() {
  const p = session.user;
  const active = p?.status === "active";
  const pending = `<main class="entrance"><section class="panel center"><div class="eyebrow">Approval pending</div><h1>Your request is in</h1><p>${esc(p?.name)}, an administrator at ${esc(session.site)} needs to approve your account before you can see other members.</p><button id="refresh" class="primary">Check access</button></section></main>`;
  const nav = active
    ? `<nav>${["people", "account", ...(p.admin ? ["admin"] : [])].map((k) => `<button data-nav="${k}" aria-current="${page === k ? "page" : "false"}">${icon(k)}${k === "admin" ? "Admin" : k === "account" ? "Account" : "People"}</button>`).join("")}</nav>`
    : "";
  app.innerHTML =
    brand() +
    nav +
    (token !== null || !p
      ? signIn()
      : !active
        ? pending
        : `<main class="content">${session.demo ? '<div class="demo">Local testing · Test identities are simulated. Use sample data only.</div>' : ""}${page === "admin" ? adminPage() : page === "account" ? account(p) : directory(p)}</main>`);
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
  const next = await api<Session>("/api/v1/me");
  if (generation !== epoch) return;
  if (session?.user?.id !== next.user?.id) {
    search = "";
    filter = "all";
  }
  session = next;
  avatarData = undefined;
  const p = next.user;
  const signedIn = p?.status === "active" && token === null;
  if (!signedIn) page = "";
  else if (
    !["account", "people", "admin"].includes(page) ||
    (page === "admin" && !p.admin)
  )
    page = p.admin ? "people" : "account";
  if (page === "people" || page === "admin") {
    const [directory, config] = await Promise.all([
      api<Person[]>("/api/v1/people"),
      page === "admin" ? api<Settings>("/api/v1/admin") : Promise.resolve(null),
    ]);
    if (generation !== epoch) return;
    people = directory;
    if (config) settings = config;
  }
  if (location.pathname !== "/" + page)
    history.replaceState({}, "", "/" + page);
  draw();
}
function ask(title: string, message: string, action: string): Promise<boolean> {
  dialog.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2><p>${esc(message)}</p><div class="flex end"><button autofocus value="cancel">Cancel</button><button class="primary" value="yes">${esc(action)}</button></div></form>`;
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
        '<main class="entrance"><section class="panel center"><h1>Could not open Nexus</h1><p>Check the connection and try again.</p><button class="secondary" id="refresh">Retry</button></section></main>';
    notify(error instanceof Error ? error.message : "Action failed.");
  } finally {
    if (button) button.disabled = false;
  }
}
async function save(path: string, data: unknown, message: string) {
  await api(path, data);
  await reload();
  notify(message);
}
async function launch(provider: string, link: boolean) {
  const r = await api<{ url: string }>("/auth/login/" + provider, { link });
  location.assign(r.url);
}
async function act(b: HTMLButtonElement) {
  const d = b.dataset;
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
    token = null;
    await save("/auth/logout", {}, "Signed out of Nexus.");
  } else if (b.id === "claim") {
    await api("/auth/operator", { token });
    token = null;
    page = "people";
    await reload();
  } else if (d.nav) {
    filter = d.pending ? "pending" : "all";
    search = "";
    history.pushState({}, "", "/" + d.nav);
    page = d.nav;
    await reload();
  } else if (d.setup) {
    const k = d.setup;
    setup({
      provider: k,
      name: names[k],
      logo: logos[k],
      site: session.site,
      origin: settings.origin,
      local: session.local,
      replace: settings.registered.includes(k),
      connected: session.user!.providers.includes(k),
      save: async (data) => {
        await api("/api/v1/admin/providers/" + k, data);
      },
      manifest: () => api("/api/v1/admin/github-manifest", {}),
      finish: async (connect) => {
        await run(async () => {
          await reload();
          notify(names[k] + " credentials saved.");
          if (connect) await launch(k, true);
        });
      },
    });
  } else if (d.connection) {
    const link = !!session.user;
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
        "People already approved will keep their access. New registrations will need review.",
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
  } else if (d.action) {
    const u = people.find((p) => p.id === Number(d.id))!;
    const reason: Record<string, string> = {
      disable:
        "All sessions will end. Linked logins will be blocked. The account record will remain.",
      reject:
        "This request will be declined and sign-in blocked until you restore the account.",
      approve: "This person will be able to see the member directory.",
      restore: "The account will be pending until you approve it.",
    };
    if (
      await ask(
        actions[d.action] + " " + u.name + "?",
        (u.email || "Account #" + d.id) + " · " + reason[d.action],
        actions[d.action],
      )
    ) {
      await save(
        "/api/v1/admin/users/" + d.id,
        { action: d.action },
        "Account updated.",
      );
    }
  } else if (b.id === "reset-photo") {
    avatarData = "";
    el("#portrait").innerHTML = avatar({
      ...session.user!,
      avatar: session.user!.picture ?? null,
    });
    el<HTMLInputElement>("#image").value = "";
  }
}
app.addEventListener("click", (e) => {
  const b = (e.target as Element).closest("button");
  if (b && (b.type !== "submit" || !b.form)) void run(() => act(b), b);
});
app.addEventListener("submit", (e) => {
  e.preventDefault();
  const f = e.target as HTMLFormElement,
    values = new FormData(f);
  void run(async () => {
    if (f.id === "domain") {
      const value = String(values.get("domain")).trim().toLowerCase();
      if (
        await ask(
          "Approve new users at " + value + "?",
          "Every verified account at this exact domain will gain access automatically. Include only domains you trust.",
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
      await api("/auth/local", {
        name: values.get("name"),
        email: values.get("email"),
        verified: values.has("verified"),
      });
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
  const input = e.target as HTMLInputElement;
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
  page = location.pathname.slice(1);
  void run(reload);
});
window.addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});
window.setInterval(async () => {
    if (document.hidden || document.querySelector("dialog[open]") || !session?.user) return;
  try {
    const next = await api<Session>("/api/v1/me");
    if (
      next.user?.id !== session.user.id ||
      next.user?.status !== session.user.status
    )
      await reload();
  } catch {
    /* Retry on the next poll. */
  }
}, 15000);
void run(reload);
if (initial.searchParams.get("created") === "github")
  notify("GitHub credentials saved. Choose Connect to link your account.");
if (failure)
  notify(
    failure === "manifest"
      ? "GitHub setup failed or expired. Try again from Admin."
      : failure === "unlinked"
        ? "This login is not linked to the administrator. Sign in with a console link first."
        : failure === "disabled"
          ? "This account was decommissioned."
          : failure === "linked"
            ? "This login is already in use. Accounts were left unchanged."
            : "Sign-in was canceled or could not be verified.",
  );
