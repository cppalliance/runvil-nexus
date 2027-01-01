// Scope: Render SMTP sender cards, parse Amazon SES SMTP credential CSVs, and drive the mail setup modal.
// Excludes: Invitation issuance and list management belong to invitations/invitations.

import type { Inbox } from "../transport/schemas";
import { escapeHtml } from "../shell/dom";
import { icon } from "../shell/icons";
import { parseSesCredentials } from "./ses-csv";

const MAIL_PROVIDERS = {
  ses: "Amazon SES",
  gmail: "Gmail",
  custom: "Other SMTP",
} as const;

type MailProvider = keyof typeof MAIL_PROVIDERS;

const SES_REGIONS = [
  "us-east-2",
  "us-east-1",
  "us-west-2",
  "ca-central-1",
  "eu-central-1",
  "eu-west-1",
  "eu-west-2",
  "eu-north-1",
  "ap-southeast-1",
  "ap-southeast-2",
  "ap-northeast-1",
  "ap-south-1",
  "sa-east-1",
] as const;

export function renderSenderCard(inbox: Inbox, demo: boolean): string {
  if (demo) {
    return `<section class="panel block"><h2>Invitation email</h2><p>Local test mode creates preview links only. Set up a sender on the real installation.</p></section>`;
  }
  return `<section class="panel block"><h2>Invitation email</h2>
  ${
    inbox.smtp
      ? `<p class="ok">${escapeHtml(inbox.from || "Sender configured")}</p><small>${escapeHtml(inbox.host || "")}</small>
    <div class="flex wrap actions"><button type="button" class="secondary" id="test-mail">Send test to sender</button><button type="button" class="danger" id="disconnect-mail">Disconnect</button></div>
    <p>To change senders, choose a service. The current sender stays in place until the replacement passes its test.</p>`
      : "<p>Choose a sender for automatic invitations. Use a mailbox you control. Team members never need your mail credentials.</p>"
  }
    <div class="flex wrap actions">${Object.entries(MAIL_PROVIDERS)
      .map(
        ([slug, label]) =>
          `<button type="button" class="secondary" data-mail="${slug}">${label}</button>`,
      )
      .join("")}</div>
    <small class="actions">Sign-in services only identify members. Email setup is separate.</small>
  </section>`;
}

const externalLink = (url: string, label: string): string =>
  `<a href="${url}" class="draft" target="_blank" rel="noopener noreferrer">${label} ↗</a>`;

export function openMailSetupModal(
  key: string,
  inbox: Inbox,
  suggestion: string,
  save: (data: unknown) => Promise<void>,
  done: () => Promise<void>,
): void {
  if (key !== "ses" && key !== "gmail" && key !== "custom") return;
  const provider: MailProvider = key;
  const gmail = provider === "gmail";
  const ses = provider === "ses";
  const modal = document.createElement("dialog");
  modal.className = "setup mail-setup";
  modal.setAttribute("aria-labelledby", "mail-title");
  const initialFrom = inbox.from || suggestion;
  const initialRegion = inbox.host?.split(".")[1];
  modal.innerHTML = `<div class="flex between"><h2 id="mail-title">${MAIL_PROVIDERS[provider]} sender</h2><button type="button" id="close-mail" aria-label="Close">${icon("close")}</button></div>
  <form autocomplete="off" id="mail">
    <label>${gmail ? "Gmail or Google Workspace address" : "From address"}<input type="email" name="from" required maxlength="254" placeholder="invitations@example.org" value="${escapeHtml(initialFrom)}"></label>
    ${
      ses
        ? `<label>AWS region<select name="region">${SES_REGIONS.map((r) => `<option value="${r}" ${r === initialRegion ? "selected" : ""}>${r}${r === "us-east-2" ? " · Ohio" : ""}</option>`).join("")}</select></label>
    <div id="aws-steps"></div>
    <label class="secondary file">Import SES SMTP CSV<input type="file" accept=".csv,text/csv" id="smtp-csv"></label>`
        : ""
    }
    ${
      gmail
        ? `<div>${externalLink("https://myaccount.google.com/apppasswords", "Create Google app password")}
    <p>Use a dedicated mailbox with 2-Step Verification. Name the app Runvil Nexus. Paste the 16-character app password below. Keep your normal Google password private.</p>
    <small>Some managed accounts block app passwords. Choose another service if this option is unavailable.</small></div>`
        : ""
    }
    ${provider === "custom" ? `<label>SMTP server<input required name="host" placeholder="smtp.example.org"></label><label>Connection<select name="port"><option value="465">TLS · 465</option><option value="587">STARTTLS · 587</option></select></label>` : ""}
    ${gmail ? "" : '<label>SMTP username<input name="username" required autocomplete="off"></label>'}
    <label>${gmail ? "Google app password" : "SMTP password"}<input type="password" name="password" required autocomplete="new-password"></label>
    <small>We'll send one test message to the From address. Nexus saves encrypted credentials only after the mail server accepts it.</small>
    <div role="status" class="setup-result" aria-live="polite"></div>
    <button class="primary" type="submit">Send test and save</button>
  </form>`;

  const form = modal.querySelector("form");
  const message = modal.querySelector<HTMLElement>("[role=status]");
  const submit = form?.querySelector<HTMLButtonElement>('button[type="submit"]');
  const close = modal.querySelector<HTMLButtonElement>("#close-mail");
  if (!form || !message || !submit || !close) return;

  const field = (name: string): HTMLInputElement =>
    form.elements.namedItem(name) as HTMLInputElement;

  close.onclick = () => modal.close();
  modal.oncancel = (event) => {
    if (submit.disabled) event.preventDefault();
  };
  modal.onclose = () => {
    form.reset();
    modal.remove();
  };

  if (ses) {
    const renderSteps = (): void => {
      const region = field("region").value;
      const url = `https://${region}.console.aws.amazon.com/ses/home?region=${region}#/`;
      const container = modal.querySelector("#aws-steps");
      if (!container) return;
      container.innerHTML = `<ol>
       <li>${externalLink(url + "verified-identities", "Verify your sender")}<small>Choose Create identity → Email address. Use the From address above and click the verification link in your inbox.</small></li>
       <li>${externalLink(url + "smtp", "Create SMTP credentials")}<small>Choose Create SMTP credentials, then download the CSV and import it below. Use the same region throughout.</small></li>
       <li>${externalLink(url + "account", "Check production access")}<small>In the sandbox only verified recipients can receive mail. Request production access for transactional email before inviting other people. A self-test can succeed in the sandbox.</small></li>
      </ol>`;
    };
    field("region").onchange = renderSteps;
    renderSteps();
    const csvInput = modal.querySelector<HTMLInputElement>("#smtp-csv");
    if (csvInput) {
      csvInput.onchange = async () => {
        const file = csvInput.files?.[0];
        if (!file) return;
        field("username").value = "";
        field("password").value = "";
        try {
          if (file.size > 16_384) {
            throw new Error("Choose a single SES SMTP credentials CSV.");
          }
          const creds = parseSesCredentials(await file.text());
          field("username").value = creds.username;
          field("password").value = creds.password;
          message.textContent =
            "SMTP credentials imported. Check your sender and region.";
        } catch (err) {
          message.textContent =
            err instanceof Error ? err.message : "Sender setup failed.";
        } finally {
          csvInput.value = "";
        }
      };
    }
  }

  form.onsubmit = async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    const from = field("from").value.trim();
    const password = field("password").value;
    if (gmail && password.replace(/\s/g, "").length !== 16) {
      message.textContent = "Enter the 16-character app password from Google.";
      return;
    }
    const data = {
      from,
      username: gmail ? from : field("username").value.trim(),
      password: gmail ? password.replace(/\s/g, "") : password,
      host: gmail
        ? "smtp.gmail.com"
        : ses
          ? "email-smtp." + field("region").value + ".amazonaws.com"
          : field("host").value.trim(),
      port: provider === "custom" ? Number(field("port").value) : 465,
    };
    submit.disabled = close.disabled = true;
    message.textContent = "Submitting test message…";
    try {
      await save(data);
    } catch (err) {
      message.textContent =
        err instanceof Error ? err.message : "Sender setup failed.";
      submit.disabled = close.disabled = false;
      return;
    }
    modal.close();
    await done();
  };

  document.body.append(modal);
  modal.showModal();
}
