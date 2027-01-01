// Scope: Drive the OAuth/OIDC provider setup dialog, Google client JSON import, and GitHub App manifest form.
// Excludes: Rendering the Administration overview page belongs to admin/admin.

import * as v from "valibot";
import { copyText } from "../shell/clipboard";

const googleClientSchema = v.object({
  web: v.object({
    client_id: v.string(),
    client_secret: v.string(),
    redirect_uris: v.array(v.string()),
  }),
});

interface ProviderGuide {
  url: string;
  portal: string;
  steps: string;
  id?: string;
  secret?: string;
}

const PROVIDER_GUIDES: Record<string, ProviderGuide> = {
  "google-oauth2": {
    url: "https://console.cloud.google.com/auth/clients/create",
    portal: "Google Auth Platform",
    steps:
      "Select a project and complete Branding and Audience if prompted. Create a Web application client. Add the redirect URI below, then download the client JSON.",
  },
  github: {
    url: "https://github.com/settings/applications/new",
    portal: "GitHub OAuth Apps",
    steps:
      "Create an OAuth App with this homepage and callback. Generate a client secret and enter it below.",
  },
  windowslive: {
    url: "https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/CreateApplicationBlade",
    portal: "Microsoft Entra",
    id: "Application (client) ID",
    secret: "Client secret value",
    steps:
      "Register an application for personal Microsoft accounts. Choose Web for the redirect. Under Certificates & secrets, create a client secret and copy its value.",
  },
  facebook: {
    url: "https://developers.facebook.com/apps/creation/",
    portal: "Meta for Developers",
    id: "App ID",
    secret: "App secret",
    steps:
      "Create an app with Facebook Login. Add the callback under Valid OAuth Redirect URIs. Find the ID and secret in App settings → Basic. In development mode, use an app role or test user.",
  },
  apple: {
    url: "https://developer.apple.com/account/resources/identifiers/list/serviceId",
    portal: "Apple Developer",
    id: "Services ID",
    steps:
      "Enable Sign in with Apple on a Services ID linked to your primary App ID. Add the domain and return URL. Create a Sign in with Apple key and download its .p8 file.",
  },
};

export interface ProviderSetupOptions {
  site: string;
  origin: string;
  local: boolean;
  provider: string;
  name: string;
  logo: string;
  replace: boolean;
  connected: boolean;
  save: (data: Record<string, string | boolean>) => Promise<void>;
  manifest: () => Promise<{ state: string; manifest: unknown }>;
  finish: (connect: boolean) => Promise<void>;
}

export function openProviderSetupModal(options: ProviderSetupOptions): void {
  const slug = options.provider;
  const guide = PROVIDER_GUIDES[slug];
  if (!guide) throw new Error("Unknown sign-in provider.");
  const google = slug === "google-oauth2";
  const apple = slug === "apple";
  const github = slug === "github" && !options.replace;
  const callback = options.origin + "/auth/callback" + (google ? "" : "/" + slug);
  const blocked = apple && options.local;

  const dialog = document.createElement("dialog");
  dialog.className = "setup";
  dialog.setAttribute("aria-labelledby", "setup-title");
  const field = (name: string, title: string, secret = false): string =>
    `<label>${title}<input name="${name}" type="${secret ? "password" : "text"}" autocomplete="${secret ? "new-password" : "off"}" spellcheck="false" required></label>`;
  const copyRow = (name: string, title: string): string =>
    `<div><label for="copy-${name}">${title}</label><span class="flex"><input id="copy-${name}" name="${name}" readonly><button type="button" data-copy="${name}" class="secondary">Copy</button></span></div>`;

  dialog.innerHTML = `<div class="between flex"><h2 class="flex" id="setup-title">${options.logo} ${options.name} setup</h2><button type="button" class="secondary" id="dismiss">Close</button></div>
  ${
    blocked
      ? `<p>Apple requires a public HTTPS domain. Set up Apple from the deployed Nexus so the return URL points to the right installation.</p><a target="_blank" rel="noopener noreferrer" href="${guide.url}">Open Apple Developer ↗</a>`
      : `
  ${github ? `<section><h3>Register a GitHub App</h3><p>Nexus fills in the URLs and requests read access to email addresses. GitHub asks you to confirm the app name, then sends the credentials back here. No repository permissions are requested.</p><button type="button" id="manifest" class="primary wide">Register on GitHub ↗</button></section><details><summary>Use an existing app or set up manually</summary>` : ""}
  <form autocomplete="off">
    <div><a target="_blank" rel="noopener noreferrer" href="${guide.url}">Open ${guide.portal} ↗</a><p>${guide.steps}</p></div>
    ${copyRow("site", "Application name")}
    ${apple ? copyRow("domain", "Domain") : slug === "github" ? copyRow("home", "Homepage URL") : ""}
    ${copyRow("callback", apple ? "Return URL" : "Authorized redirect URI")}
    ${google ? `<label class="file secondary">Import Google client JSON<input id="googleFile" type="file" accept=".json,application/json"></label>` : ""}
    ${field("client_id", guide.id ?? "Client ID")}
    ${apple ? field("team_id", "Team ID") + field("key_id", "Key ID") + '<label>Apple private key (.p8)<input type="file" accept=".p8" id="appleFile" required></label>' : field("client_secret", guide.secret ?? "Client secret", true)}
    <small>${options.replace ? "Saving replaces your current credentials and enables sign-in. " : ""}Credentials are encrypted on this Nexus. ${options.connected ? "" : "Connecting your account grants this login administrator access."}</small>
    <div class="flex end wrap"><button class="${options.connected ? "primary" : "secondary"}" type="submit">Save &amp; enable</button>${options.connected ? "" : '<button class="primary" value="connect" type="submit">Save &amp; connect</button>'}</div>
  </form>${github ? "</details>" : ""}`
  }
  <div class="setup-result" role="status" hidden></div>`;

  document.body.append(dialog);
  dialog.onclose = () => dialog.remove();
  const dismiss = dialog.querySelector<HTMLButtonElement>("#dismiss");
  if (dismiss) dismiss.onclick = () => dialog.close();
  dialog.showModal();
  if (blocked) return;

  const result = dialog.querySelector<HTMLElement>(".setup-result");
  const input = (key: string): HTMLInputElement => {
    const el = dialog.querySelector<HTMLInputElement>(`input[name="${key}"]`);
    if (!el) throw new Error(`Missing setup input: ${key}`);
    return el;
  };
  const showMessage = (text: string): void => {
    if (!result) return;
    result.hidden = false;
    result.textContent = text;
  };

  input("site").value = options.site;
  if (apple) input("domain").value = new URL(options.origin).hostname;
  if (slug === "github") input("home").value = options.origin;
  input("callback").value = callback;

  dialog.querySelectorAll<HTMLButtonElement>("[data-copy]").forEach((btn) => {
    btn.onclick = async () => {
      const target = btn.dataset.copy;
      if (!target) return;
      const control = input(target);
      if (await copyText(control.value, control)) {
        btn.textContent = "Copied";
        setTimeout(() => (btn.textContent = "Copy"), 1500);
      } else {
        showMessage("Copy the selected value to your clipboard.");
      }
    };
  });

  const googleFile = dialog.querySelector<HTMLInputElement>("#googleFile");
  if (googleFile) {
    googleFile.onchange = async () => {
      const jsonFile = googleFile.files?.[0];
      if (!jsonFile) return;
      input("client_id").value = "";
      input("client_secret").value = "";
      try {
        if (jsonFile.size > 65_536) throw new Error();
        const { web } = v.parse(
          googleClientSchema,
          JSON.parse(await jsonFile.text()),
        );
        if (!web.client_id || !web.client_secret) throw new Error();
        if (!web.redirect_uris.includes(callback)) {
          showMessage(
            "Add this exact redirect URI in Google, then download the updated JSON.",
          );
          return;
        }
        input("client_id").value = web.client_id;
        input("client_secret").value = web.client_secret;
        showMessage(
          "Google client imported. The redirect URI matches this Nexus.",
        );
      } catch {
        showMessage(
          "Choose the downloaded JSON for a Google Web application client.",
        );
      } finally {
        googleFile.value = "";
      }
    };
  }

  const manifestButton = dialog.querySelector<HTMLButtonElement>("#manifest");
  if (manifestButton) {
    manifestButton.onclick = async () => {
      manifestButton.disabled = true;
      try {
        const data = await options.manifest();
        if (!dialog.open) return;
        const post = document.createElement("form");
        post.method = "post";
        post.action =
          "https://github.com/settings/apps/new?state=" +
          encodeURIComponent(data.state);
        const hidden = document.createElement("input");
        hidden.type = "hidden";
        hidden.name = "manifest";
        hidden.value = JSON.stringify(data.manifest);
        post.append(hidden);
        dialog.append(post);
        post.submit();
      } catch (err) {
        manifestButton.disabled = false;
        showMessage(err instanceof Error ? err.message : "Registration failed.");
      }
    };
  }

  const form = dialog.querySelector("form");
  if (!form) return;
  form.onsubmit = async (event) => {
    event.preventDefault();
    const connect = event.submitter?.getAttribute("value") === "connect";
    const buttons = form.querySelectorAll<HTMLButtonElement>("button");
    buttons.forEach((b) => (b.disabled = true));
    try {
      const data: Record<string, string | boolean> = {
        client_id: input("client_id").value.trim(),
        replace: options.replace,
      };
      if (apple) {
        const keyFile =
          dialog.querySelector<HTMLInputElement>("#appleFile")?.files?.[0];
        if (!keyFile || keyFile.size > 16_384) {
          throw new Error("Choose an Apple .p8 signing key.");
        }
        data.client_secret = await keyFile.text();
        data.team_id = input("team_id").value.trim();
        data.key_id = input("key_id").value.trim();
      } else {
        data.client_secret = input("client_secret").value.trim();
      }
      await options.save(data);
      dialog.close();
      await options.finish(connect);
    } catch (err) {
      showMessage(err instanceof Error ? err.message : "Setup failed.");
    } finally {
      buttons.forEach((b) => (b.disabled = false));
    }
  };
}
