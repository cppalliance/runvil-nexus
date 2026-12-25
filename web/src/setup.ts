import * as v from "valibot";

const googleClient = v.object({
  web: v.object({
    client_id: v.string(),
    client_secret: v.string(),
    redirect_uris: v.array(v.string()),
  }),
});

type Guide = {
  url: string;
  portal: string;
  steps: string;
  id?: string;
  secret?: string;
};
const guides: Record<string, Guide> = {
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

type SetupActions = {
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
};

export function setup(a: SetupActions): void {
  const k = a.provider,
    guide = guides[k],
    google = k === "google-oauth2",
    apple = k === "apple";
  if (!guide) throw Error("Unknown sign-in provider.");
  const github = k === "github" && !a.replace;
  const callback = a.origin + "/auth/callback" + (google ? "" : "/" + k);
  const blocked = apple && a.local;
  const dialog = document.createElement("dialog");
  dialog.className = "setup";
  dialog.setAttribute("aria-labelledby", "setup-title");
  const field = (name: string, title: string, secret = false) =>
    `<label>${title}<input name="${name}" type="${secret ? "password" : "text"}" autocomplete="${secret ? "new-password" : "off"}" spellcheck="false" required></label>`;
  const copy = (name: string, title: string) =>
    `<div><label for="copy-${name}">${title}</label><span class="flex"><input id="copy-${name}" name="${name}" readonly><button type="button" data-copy="${name}" class="secondary">Copy</button></span></div>`;
  dialog.innerHTML = `<div class="between flex"><h2 class="flex" id="setup-title">${a.logo} ${a.name} setup</h2><button type="button" class="secondary" id="dismiss">Close</button></div>
  ${
    blocked
      ? '<p>Apple requires a public HTTPS domain. Set up Apple from the deployed Nexus so the return URL points to the right installation.</p><a target="_blank" rel="noopener noreferrer" href="' +
        guide.url +
        '">Open Apple Developer ↗</a>'
      : `
  ${github ? `<section><h3>Register a GitHub App</h3><p>Nexus fills in the URLs and requests read access to email addresses. GitHub asks you to confirm the app name, then sends the credentials back here. No repository permissions are requested.</p><button id="manifest" class="primary wide">Register on GitHub ↗</button></section><details><summary>Use an existing app or set up manually</summary>` : ""}
  <form autocomplete="off">
    <div><a target="_blank" rel="noopener noreferrer" href="${guide.url}">Open ${guide.portal} ↗</a><p>${guide.steps}</p></div>
    ${copy("site", "Application name")}
    ${apple ? copy("domain", "Domain") : k === "github" ? copy("home", "Homepage URL") : ""}
    ${copy("callback", apple ? "Return URL" : "Authorized redirect URI")}
    ${google ? `<label class="file secondary">Import Google client JSON<input id="googleFile" type="file" accept=".json,application/json"></label>` : ""}
    ${field("client_id", guide.id ?? "Client ID")}
    ${apple ? field("team_id", "Team ID") + field("key_id", "Key ID") + '<label>Apple private key (.p8)<input type="file" accept=".p8" id="appleFile" required></label>' : field("client_secret", guide.secret ?? "Client secret", true)}
    <small>${a.replace ? "Saving replaces your current credentials and enables sign-in. " : ""}Credentials are encrypted on this Nexus. ${a.connected ? "" : "Connecting your account grants this login administrator access."}</small>
    <div class="flex end wrap"><button class="${a.connected ? "primary" : "secondary"}" type="submit">Save &amp; enable</button>${a.connected ? "" : '<button class="primary" value="connect" type="submit">Save &amp; connect</button>'}</div>
  </form>${github ? "</details>" : ""}`
  }
  <div class="setup-result" role="status" hidden></div>`;
  document.body.append(dialog);
  dialog.onclose = () => dialog.remove();
  dialog.querySelector<HTMLButtonElement>("#dismiss")!.onclick = () =>
    dialog.close();
  dialog.showModal();
  if (blocked) return;
  const result = dialog.querySelector<HTMLElement>(".setup-result")!;
  const input = (key: string) =>
    dialog.querySelector<HTMLInputElement>('input[name="' + key + '"]')!;
  function message(text: string) {
    result.hidden = false;
    result.textContent = text;
  }
  input("site").value = a.site;
  if (apple) input("domain").value = new URL(a.origin).hostname;
  if (k === "github") input("home").value = a.origin;
  input("callback").value = callback;
  dialog.querySelectorAll<HTMLButtonElement>("[data-copy]").forEach(
    (b) =>
      (b.onclick = async () => {
        const control = input(b.dataset.copy!);
        try {
          await navigator.clipboard.writeText(control.value);
          b.textContent = "Copied";
          setTimeout(() => (b.textContent = "Copy"), 1500);
        } catch {
          control.select();
          message("Copy the selected value to your clipboard.");
        }
      }),
  );
  const file = dialog.querySelector<HTMLInputElement>("#googleFile");
  if (file)
    file.onchange = async () => {
      const json = file.files?.[0];
      if (!json) return;
      input("client_id").value = input("client_secret").value = "";
      try {
        if (json.size > 65536) throw Error();
        const { web } = v.parse(googleClient, JSON.parse(await json.text()));
        if (!web?.client_id || !web?.client_secret) throw Error();
        if (!web.redirect_uris.includes(callback)) {
          message(
            "Add this exact redirect URI in Google, then download the updated JSON.",
          );
          return;
        }
        input("client_id").value = web.client_id;
        input("client_secret").value = web.client_secret;
        message("Google client imported. The redirect URI matches this Nexus.");
      } catch {
        message(
          "Choose the downloaded JSON for a Google Web application client.",
        );
      } finally {
        file.value = "";
      }
    };
  const manifest = dialog.querySelector<HTMLButtonElement>("#manifest");
  if (manifest)
    manifest.onclick = async () => {
      manifest.disabled = true;
      try {
        const data = await a.manifest();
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
      } catch (e) {
        manifest.disabled = false;
        message(e instanceof Error ? e.message : "Registration failed.");
      }
    };
  const form = dialog.querySelector("form")!;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const connect = e.submitter?.getAttribute("value") === "connect";
    const buttons = form.querySelectorAll<HTMLButtonElement>("button");
    buttons.forEach((b) => (b.disabled = true));
    try {
      const data: Record<string, string | boolean> = {
        client_id: input("client_id").value.trim(),
        replace: a.replace,
      };
      if (apple) {
        const key =
          dialog.querySelector<HTMLInputElement>("#appleFile")?.files?.[0];
        if (!key || key.size > 16384)
          throw Error("Choose an Apple .p8 signing key.");
        data.client_secret = await key.text();
        data.team_id = input("team_id").value.trim();
        data.key_id = input("key_id").value.trim();
      } else data.client_secret = input("client_secret").value.trim();
      await a.save(data);
      dialog.close();
      await a.finish(connect);
    } catch (err) {
      message(err instanceof Error ? err.message : "Setup failed.");
    } finally {
      buttons.forEach((b) => (b.disabled = false));
    }
  };
}
