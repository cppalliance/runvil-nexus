// Scope: Bootstrap the Nexus SPA, coordinate top-level navigation, session polling, and delegate actions to feature areas.
// Excludes: Feature rendering and dialogs live in auth, account, people, admin, invitations, and workspace; HTTP lives in transport.

import { cropAvatarFile, renderAccountView } from "./account/account";
import { renderAdminView } from "./admin/admin";
import { openProviderSetupModal } from "./admin/provider-setup";
import { authFailureMessage, renderSignInView } from "./auth/sign-in";
import {
  renderInvitationRows,
  renderInvitationsView,
  showManualInviteModal,
} from "./invitations/invitations";
import { openMailSetupModal } from "./invitations/mail";
import {
  confirmLoginTransfer,
  confirmMemberAction,
} from "./people/decisions";
import {
  personGroup,
  REGISTRATION_POLICIES,
  renderDirectoryRows,
  renderDirectoryView,
} from "./people/directory";
import { installAvatarFallback, renderAvatar } from "./shell/avatar";
import { copyText } from "./shell/clipboard";
import { confirmDialog, escapeHtml, queryRequired } from "./shell/dom";
import { icon, logos, providerLabel } from "./shell/icons";
import { loadTheme, toggleTheme } from "./shell/theme";
import { mountStudio, type StudioController } from "./studio/studio";
import { api, studioApi } from "./transport/client";
import type {
  Inbox,
  InferenceSettings,
  Person,
  Session,
  Settings,
} from "./transport/schemas";
import {
  isWorkspaceRoute,
  mountWorkspace,
  type WorkspaceController,
} from "./workspace/workspace";

const appRoot = queryRequired("#app");
const noticeEl = queryRequired("#notice");
const confirmEl = queryRequired<HTMLDialogElement>("#confirm");

const initialUrl = new URL(location.href);
let inviteToken = new URLSearchParams(initialUrl.hash.slice(1)).get("invite");
let operatorToken = new URLSearchParams(initialUrl.hash.slice(1)).get(
  "operator",
);
if (operatorToken !== null) inviteToken = null;
const initialFailure = initialUrl.searchParams.get("error");
history.replaceState({}, "", location.pathname);

let currentWorkspace: WorkspaceController | undefined;
let currentStudio: StudioController | undefined;
let session: Session;
let inbox: Inbox;
let settings: Settings;
let inferenceSettings: InferenceSettings | null = null;
let people: Person[] = [];
let page = location.pathname.slice(1);
let filter = "all";
let search = "";
let avatarData: string | undefined;
let noticeTimer = 0;
let epoch = 0;
let theme = loadTheme();

installAvatarFallback();

function notify(text: string): void {
  noticeEl.textContent = text;
  noticeEl.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => {
    noticeEl.hidden = true;
  }, 5500);
}

function ask(title: string, message: string, action: string): Promise<boolean> {
  return confirmDialog(confirmEl, title, message, action);
}

function renderBrandHeader(): string {
  const user = session.user;
  return `<header><div class="bar">
    <a class="wordmark" href="/" aria-label="Runvil Nexus home"><i></i>runvil <span>/</span> <b>nexus</b></a>
    <a class="docs-home" href="/docs/">Docs</a>
    <div class="grow"></div>
    <span class="hostname">${escapeHtml(location.host)}</span>
    <button type="button" class="square" id="theme" aria-label="Switch to ${theme === "dark" ? "light" : "dark"} mode">${icon(theme === "dark" ? "sun" : "moon")}</button>
    ${user ? `<a class="me" data-nav="account" href="/account" aria-label="My account">${renderAvatar(user)}<span>${escapeHtml(user.name)}</span></a><button type="button" class="square" id="out" title="Sign out" aria-label="Sign out">${icon("exit")}</button>` : ""}
    </div></header>`;
}

function paintPeopleRows(): void {
  const listEl = document.querySelector("#list");
  if (!listEl) return;
  listEl.innerHTML = renderDirectoryRows(session, people, filter, search);
}

function isStudioRoute(route: string): boolean {
  return route === "home" || /^bundle\/[1-9]\d{0,9}$/.test(route);
}

async function navigate(target: string, push = true): Promise<void> {
  if (currentWorkspace && !(await currentWorkspace.leave())) return;
  if (currentStudio && !(await currentStudio.leave())) return;
  const path = target === "home" ? "/" : "/" + target;
  if (push) history.pushState({}, "", path);
  page = target;
  await reload();
  appRoot.querySelector("main")?.focus();
}

function draw(): void {
  if ((currentWorkspace || currentStudio) && noticeEl.querySelector("button")) {
    noticeEl.hidden = true;
  }
  currentWorkspace?.dispose();
  currentWorkspace = undefined;
  currentStudio?.dispose();
  currentStudio = undefined;

  const user = session.user;
  const active =
    user?.status === "active" &&
    inviteToken === null &&
    operatorToken === null;

  const pendingMarkup =
    user && !active
      ? `<main tabindex="-1" class="content"><section class="panel block signup flex between wrap">
  <div><div class="eyebrow">Approval pending</div><h1>Your request is in</h1>
  <p>${escapeHtml(session.site)} will show your profile to an administrator. You can update it while you wait. This page checks for approval automatically.</p></div>
  <button type="button" id="refresh" class="secondary">${icon("refresh")} Check access</button></section>${renderAccountView(session, user)}</main>`
      : "";

  const navMarkup =
    active && user
      ? `<nav aria-label="Primary">${[
          "home",
          "inbox",
          "people",
          ...(user.operator || user.admin ? ["invitations"] : []),
          "account",
          ...(user.admin ? ["admin"] : []),
        ]
          .map(
            (slug) =>
              `<a data-nav="${slug}" href="/${slug === "home" ? "" : slug}" aria-current="${page === slug || (slug === "home" && page.startsWith("bundle/")) || (slug === "inbox" && page.startsWith("inbox/")) ? "page" : "false"}">${icon(slug)}${
                slug === "home"
                  ? "Home"
                  : slug === "inbox"
                    ? 'Inbox <span class="count" id="unread"></span>'
                    : slug === "invitations"
                      ? "Invites"
                      : slug === "admin"
                        ? "Admin"
                        : slug === "account"
                          ? "Account"
                          : "People"
              }${slug === "people" && user.admin ? `<span class="count" id="pending-count" aria-live="polite">${session.review?.pending || ""}</span>` : ""}</a>`,
          )
          .join("")}<small id="live-status"></small></nav>`
      : "";

  let mainMarkup: string;
  if (operatorToken !== null || inviteToken !== null || !user) {
    mainMarkup = renderSignInView(session, page, operatorToken, inviteToken);
  } else if (!active) {
    mainMarkup = pendingMarkup;
  } else {
    const demoBanner = session.demo
      ? '<div class="demo">Local testing · Test identities are simulated. Use sample data only.</div>'
      : "";
    const content =
      page === "invitations"
        ? renderInvitationsView(
            inbox,
            user.admin,
            session.demo,
            session.configured || session.demo,
          )
        : page === "admin"
          ? renderAdminView(session, settings, people, inbox, inferenceSettings)
          : page === "account"
            ? renderAccountView(session, user)
            : isStudioRoute(page)
              ? '<div id="studio">Loading Studio…</div>'
              : isWorkspaceRoute(page)
                ? '<div id="workspace">Loading workspace…</div>'
                : renderDirectoryView(session, user, people, filter, search);
    mainMarkup = `<main tabindex="-1" class="content">${demoBanner}${content}</main>`;
  }

  appRoot.innerHTML = renderBrandHeader() + navMarkup + mainMarkup;

  if (active && user) {
    if (isStudioRoute(page)) {
      const studioRoot = document.querySelector<HTMLElement>("#studio");
      const bundleId = page.startsWith("bundle/")
        ? Number(page.split("/")[1]) || null
        : null;
      if (studioRoot) {
        currentStudio = mountStudio(
          studioRoot,
          user.id,
          user.admin,
          bundleId,
          notify,
        );
      }
    }
    currentWorkspace = mountWorkspace(
      isStudioRoute(page) ? "people" : page,
      user.id,
      renderAvatar,
      notify,
      navigate,
    );
  }
  if (document.querySelector("#list")) {
    paintPeopleRows();
    const query = queryRequired<HTMLInputElement>("#query");
    query.oninput = () => {
      search = query.value;
      paintPeopleRows();
    };
  }
}

async function reload(): Promise<void> {
  const generation = ++epoch;
  const next = await api.session();
  if (generation !== epoch) return;
  if (session?.user?.id !== next.user?.id) {
    search = "";
    filter = "all";
  }
  session = next;
  avatarData = undefined;

  const user = next.user;
  const signedIn =
    user?.status === "active" &&
    operatorToken === null &&
    inviteToken === null;
  if (!signedIn) {
    page =
      inviteToken !== null || (!user && page === "join" && !operatorToken)
        ? "join"
        : "";
  } else if (
    (!isStudioRoute(page) &&
      !isWorkspaceRoute(page) &&
      !["account", "people", "admin", "invitations"].includes(page)) ||
    (page === "invitations" && !user.admin && !user.operator) ||
    (page === "admin" && !user.admin)
  ) {
    page = "home";
  }

  if (page === "invitations" || page === "admin") {
    const received = await api.inbox();
    if (generation !== epoch) return;
    inbox = received;
  }
  if (page === "people" || page === "admin") {
    const [directory, config, inf] = await Promise.all([
      api.people(next.user?.admin === true),
      page === "admin" ? api.settings() : Promise.resolve(null),
      page === "admin"
        ? studioApi.getInference().catch(() => null)
        : Promise.resolve(null),
    ]);
    if (generation !== epoch) return;
    people = directory;
    if (config) settings = config;
    inferenceSettings = inf;
  }

  const path = page === "home" ? "/" : "/" + page;
  if (location.pathname !== path) history.replaceState({}, "", path);
  draw();
}

async function run(
  callback: () => Promise<void>,
  button?: HTMLButtonElement | null,
): Promise<void> {
  if (button?.disabled) return;
  if (button) button.disabled = true;
  try {
    await callback();
  } catch (error) {
    if (!session || appRoot.querySelector(".loading")) {
      appRoot.innerHTML =
        '<main tabindex="-1" class="entrance"><section class="panel center"><h1>Could not open Nexus</h1><p>Check the connection and try again.</p><button type="button" class="secondary" id="refresh">Retry</button></section></main>';
    }
    notify(error instanceof Error ? error.message : "Action failed.");
  } finally {
    if (button) button.disabled = false;
  }
}

async function saveAndReload(
  path: string,
  data: unknown,
  message: string,
): Promise<void> {
  await api.post(path, data);
  await reload();
  notify(message);
}

async function launchProvider(provider: string, link: boolean): Promise<void> {
  const reply = await api.login(provider, { link, invite: inviteToken });
  location.assign(reply.url);
}

async function handleAction(
  el: HTMLButtonElement | HTMLAnchorElement,
): Promise<void> {
  const d = el.dataset;
  if (el.id === "cancel-invite") {
    inviteToken = null;
    await reload();
    return;
  }
  if (d.mail) {
    const user = session.user;
    if (!user) return;
    const suggestion =
      user.verified &&
      user.email &&
      !user.email.endsWith("@users.noreply.github.com")
        ? user.email
        : "";
    openMailSetupModal(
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
  if (el.id === "test-mail") {
    await api.post("/api/v1/admin/mail/test", {});
    notify("Test submitted. Check the sender’s inbox.");
    return;
  }
  if (el.id === "disconnect-mail") {
    if (
      await ask(
        "Disconnect mail server?",
        "You can still send invitations manually.",
        "Disconnect",
      )
    ) {
      await saveAndReload(
        "/api/v1/admin/mail",
        null,
        "Mail server disconnected.",
      );
    }
    return;
  }
  if (el.id === "disconnect-inference") {
    if (
      await ask(
        "Disconnect web inference?",
        "Web members will still be able to discuss bundles and export patches.",
        "Disconnect",
      )
    ) {
      await saveAndReload(
        "/api/v1/admin/inference",
        null,
        "Web inference disconnected.",
      );
    }
    return;
  }
  if (d.invite) {
    const item = inbox.items.find((i) => i.id === Number(d.id));
    if (d.invite === "again") {
      if (!item) return;
      if (page === "admin") {
        page = "invitations";
        history.pushState({}, "", "/invitations");
        await reload();
      }
      const field = queryRequired<HTMLInputElement>("#invite input");
      field.value = item.email;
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
    const targetLabel = clear
      ? "This removes all entries from the list."
      : (item?.email ?? "");
    if (
      await ask(
        title + "?",
        targetLabel +
          " Unused links will stop working. Existing members keep access.",
        title,
      )
    ) {
      await saveAndReload(
        "/api/v1/invitations/manage",
        { action: d.invite, id: item?.id },
        "Invitation list updated.",
      );
    }
    return;
  }
  if (el.id === "theme") {
    theme = toggleTheme(theme);
    el.innerHTML = icon(theme === "dark" ? "sun" : "moon");
    el.setAttribute(
      "aria-label",
      "Switch to " + (theme === "dark" ? "light" : "dark") + " mode",
    );
  } else if (el.id === "refresh") {
    await reload();
  } else if (el.id === "out" || el.hasAttribute("data-logout")) {
    if (currentWorkspace && !(await currentWorkspace.leave())) return;
    if (currentStudio && !(await currentStudio.leave())) return;
    operatorToken = null;
    await saveAndReload("/auth/logout", {}, "Signed out of Nexus.");
  } else if (el.id === "claim") {
    await api.post("/auth/operator", { token: operatorToken });
    operatorToken = null;
    page = "home";
    await reload();
  } else if (d.nav) {
    filter = d.pending ? "pending" : "all";
    search = "";
    await navigate(d.nav);
  } else if (d.setup) {
    const slug = d.setup;
    const logo = logos[slug];
    if (!logo) throw new Error("Unknown sign-in provider.");
    const name = providerLabel(slug);
    openProviderSetupModal({
      provider: slug,
      name,
      logo,
      site: session.site,
      origin: settings.origin,
      local: session.local,
      replace: settings.registered.includes(slug),
      connected: session.user?.providers.includes(slug) ?? false,
      save: async (data) => {
        await api.post("/api/v1/admin/providers/" + slug, data);
      },
      manifest: api.manifest,
      finish: async (connect) => {
        await run(async () => {
          await reload();
          notify(name + " credentials saved.");
          if (connect) await launchProvider(slug, true);
        });
      },
    });
  } else if (d.connection) {
    const link = Boolean(session.user) && inviteToken === null;
    if (
      link &&
      !(await ask(
        "Connect " + providerLabel(d.connection) + "?",
        "This login will have all the permissions of your Nexus account. Only connect an account you control.",
        "Continue",
      ))
    ) {
      return;
    }
    await launchProvider(d.connection, link);
  } else if (d.filter) {
    filter = d.filter;
    document
      .querySelectorAll<HTMLButtonElement>("[data-filter]")
      .forEach((btn) =>
        btn.setAttribute("aria-pressed", String(btn.dataset.filter === filter)),
      );
    paintPeopleRows();
  } else if (d.remove) {
    if (
      await ask(
        "Remove " + d.remove + "?",
        "Existing accounts keep their access. Future registrations will follow the remaining rules.",
        "Remove",
      )
    ) {
      await saveAndReload(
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
        "Disable " + providerLabel(d.provider) + "?",
        "People who rely on this provider will be unable to sign in again until you enable it.",
        "Disable",
      ))
    ) {
      return;
    }
    await saveAndReload(
      "/api/v1/admin",
      { kind: "provider", value: d.provider, enabled },
      "Sign-in settings saved.",
    );
  } else if (el.id === "copy-join") {
    const copied = await copyText(
      location.origin + "/join",
      document.querySelector<HTMLInputElement>("#join-url"),
    );
    notify(
      copied
        ? "Registration link copied."
        : "Copy the selected registration link.",
    );
  } else if (d.transfer) {
    const person = people.find((p) => p.id === Number(d.id));
    await confirmLoginTransfer(
      confirmEl,
      person,
      d.transfer,
      async (provider, transfer) => {
        const result = await api.login(provider, {
          link: true,
          invite: null,
          transfer,
        });
        location.assign(result.url);
      },
    );
  } else if (d.action) {
    const person = people.find((p) => p.id === Number(d.id));
    await confirmMemberAction(confirmEl, person, d.action, saveAndReload);
  } else if (el.id === "reset-photo" || el.id === "initials") {
    const user = session.user;
    if (!user) return;
    avatarData = el.id === "initials" ? "initials" : "";
    queryRequired("#portrait").innerHTML = renderAvatar({
      ...user,
      avatar: avatarData ? null : (user.picture ?? null),
    });
    queryRequired<HTMLInputElement>("#image").value = "";
  }
}

appRoot.addEventListener("click", (event) => {
  if (!(event.target instanceof Element)) return;
  const link = event.target.closest<HTMLAnchorElement>("a[data-nav]");
  if (link) {
    if (
      event.button ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    void run(() => handleAction(link));
    return;
  }
  const btn = event.target.closest("button");
  if (btn && (btn.type !== "submit" || !btn.form)) {
    void run(() => handleAction(btn), btn);
  }
});

appRoot.addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  const values = new FormData(form);
  void run(async () => {
    if (form.id === "invite") {
      const email = String(values.get("email")).trim();
      const manual =
        session.demo ||
        !inbox.smtp ||
        event.submitter?.getAttribute("name") === "manual";
      if (
        !manual &&
        !(await ask(
          "Send invitation?",
          email + " will receive a 24-hour link for automatic approval.",
          "Send invitation",
        ))
      ) {
        return;
      }
      const result = await api.invite({ email, manual });
      if (result.status === "manual") {
        showManualInviteModal(result, email, session.demo);
      }
      await reload();
      if (result.status !== "manual") {
        notify(
          result.status === "sent"
            ? "Submitted to mail server."
            : "Submission failed. See invitation history.",
        );
      }
    } else if (form.id === "registration") {
      const value = values.get("policy");
      if (value !== "closed" && value !== "automatic" && value !== "review") {
        throw new Error("Invalid registration policy.");
      }
      if (
        value !== session.registration &&
        (await ask(
          "Change registration?",
          REGISTRATION_POLICIES[value][1] + " Existing accounts stay unchanged.",
          "Save policy",
        ))
      ) {
        await saveAndReload(
          "/api/v1/admin",
          { kind: "registration", enabled: true, value },
          "Registration policy saved.",
        );
      }
    } else if (form.id === "domain") {
      const value = String(values.get("domain")).trim().toLowerCase();
      if (settings.domains.includes(value)) {
        throw new Error("That domain rule is already listed.");
      }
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
        await saveAndReload(
          "/api/v1/admin",
          { kind: "domain", value, enabled: true },
          "Domain added.",
        );
      }
    } else if (form.id === "local") {
      await api.post("/auth/local", {
        name: values.get("name"),
        email: values.get("email"),
        verified: values.has("verified"),
        invite: inviteToken,
      });
      inviteToken = null;
      await reload();
    } else if (form.id === "profile") {
      await saveAndReload(
        "/api/v1/me",
        { name: values.get("name"), avatar: avatarData },
        "Profile saved.",
      );
    } else if (form.id === "inference-form") {
      await saveAndReload(
        "/api/v1/admin/inference",
        {
          enabled: values.has("enabled"),
          base_url: String(values.get("base_url")).trim(),
          model: String(values.get("model")).trim(),
          api_key: String(values.get("api_key") ?? ""),
          daily_limit: Number(values.get("daily_limit")),
        },
        "Web inference settings saved.",
      );
    }
  }, form.querySelector<HTMLButtonElement>("button:not([type=button])"));
});

appRoot.addEventListener("change", (event) => {
  const input = event.target;
  if (!(input instanceof HTMLInputElement)) return;
  if (input.dataset.role) {
    const grant = input.checked;
    input.checked = !grant;
    const person = people.find((p) => p.id === Number(input.dataset.role));
    void run(() =>
      confirmMemberAction(
        confirmEl,
        person,
        grant ? "grant" : "revoke",
        saveAndReload,
      ),
    );
    return;
  }
  const file = input.files?.[0];
  if (input.id !== "image" || !file) return;
  void run(async () => {
    const encoded = await cropAvatarFile(file);
    if (!input.isConnected || !session.user) return;
    avatarData = encoded;
    queryRequired("#portrait").innerHTML = renderAvatar({
      ...session.user,
      avatar: avatarData,
    });
  }, input.form?.querySelector<HTMLButtonElement>("button.primary"));
});

window.addEventListener("popstate", () => {
  void run(async () => {
    const previous = page;
    try {
      await navigate(location.pathname.slice(1) || "home", false);
    } finally {
      if (page === previous) {
        history.replaceState(
          {},
          "",
          previous === "home" ? "/" : "/" + previous,
        );
      }
    }
  });
});

window.addEventListener("pageshow", (event) => {
  if (event.persisted) location.reload();
});

let polling = false;
async function pollSession(): Promise<void> {
  if (
    polling ||
    document.hidden ||
    document.querySelector("dialog[open]") ||
    !session?.user ||
    operatorToken ||
    inviteToken
  ) {
    return;
  }
  const currentEpoch = epoch;
  polling = true;
  try {
    const next = await api.session();
    if (currentEpoch !== epoch || document.querySelector("dialog[open]")) return;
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
        if (currentEpoch !== epoch || document.querySelector("dialog[open]")) {
          return;
        }
        people = changed;
        document
          .querySelectorAll<HTMLButtonElement>("[data-filter]")
          .forEach((btn) => {
            const countEl = btn.querySelector("b");
            if (countEl) {
              countEl.textContent = String(
                people.filter(
                  (u) =>
                    btn.dataset.filter === "all" ||
                    personGroup(u) === btn.dataset.filter,
                ).length,
              );
            }
          });
        if (page === "people") paintPeopleRows();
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
      if (currentEpoch !== epoch || document.querySelector("dialog[open]")) {
        return;
      }
      if (JSON.stringify(result.items) !== JSON.stringify(inbox.items)) {
        inbox.items = result.items;
        queryRequired("#invite-rows").innerHTML = renderInvitationRows(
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

window.setInterval(() => void pollSession(), 15_000);
document.addEventListener("visibilitychange", () => void pollSession());
window.addEventListener("hashchange", () => {
  if (location.hash.startsWith("#invite=")) location.reload();
});

void run(reload);

if (initialUrl.searchParams.get("created") === "github") {
  notify("GitHub credentials saved. Choose Connect to link your account.");
}
if (initialUrl.searchParams.get("transferred") === "1") {
  notify(
    "Login transferred. You can now sign in as administrator with that provider.",
  );
}
if (initialFailure) {
  notify(authFailureMessage(initialFailure));
}
