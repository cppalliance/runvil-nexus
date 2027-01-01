// Scope: Render the My Account profile view and crop uploaded portrait photos to 192x192 JPEG data URIs.
// Excludes: Saving the profile over HTTP belongs to app/transport; avatar rendering belongs to shell/avatar.

import type { Account, Session } from "../transport/schemas";
import { ADMIN_LINK_COMMAND, renderProviderButtons } from "../auth/sign-in";
import { renderAvatar } from "../shell/avatar";
import { escapeHtml } from "../shell/dom";
import { icon, providerLabel } from "../shell/icons";

export function renderAccountView(session: Session, account: Account): string {
  const connectButtons = renderProviderButtons(session, account);
  const roleLabel = account.admin
    ? "Administrator"
    : account.status === "pending"
      ? "Awaiting approval"
      : account.operator
        ? "Operator"
        : "Member";
  return `<div class="page-title"><div><div class="eyebrow">${escapeHtml(session.site)}</div>${
    account.status === "pending"
      ? "<strong>My account</strong>"
      : "<h1>My account</h1>"
  }</div>
      <button type="button" class="secondary" data-logout>${icon("exit")} Sign out</button></div>
    <div class="two"><section class="panel block"><h2>Profile</h2>
      <form id="profile">
        <div class="portrait" id="portrait">${renderAvatar(account)}</div>
        <div class="flex wrap"><label class="file secondary">Choose photo<input type="file" id="image" accept="image/jpeg,image/png,image/webp"></label>
        ${account.picture ? '<button type="button" id="reset-photo">Use provider photo</button>' : ""}
        <button type="button" id="initials">Use initials</button></div>
        <small>JPEG, PNG or WebP · Up to 5 MB</small>
        <label>Display name<input required name="name" maxlength="80" value="${escapeHtml(account.name)}"></label>
        <button type="submit" class="primary">Save profile</button>
      </form></section>
    <section class="panel block"><h2>Sign-in &amp; access</h2>
      <dl><dt>Role</dt><dd>${roleLabel}</dd>
      <dt>Account</dt><dd>${escapeHtml(account.email ?? (account.admin ? "Server operator" : "No email supplied"))}</dd>
      <dt>Connected</dt><dd>${account.providers.map((slug) => escapeHtml(providerLabel(slug))).join(", ")}</dd></dl>
      ${account.status === "active" && connectButtons ? `<p>Connect within ten minutes of signing in. A provider photo appears automatically unless you uploaded a photo.</p><div class="stack">${connectButtons}</div>` : ""}
      ${account.admin ? '<a class="secondary" data-nav="admin" href="/admin">Set up sign-in providers</a>' : ""}
      ${session.local && account.admin ? `<div class="hint">To return after signing out, generate a fresh link.${ADMIN_LINK_COMMAND}</div>` : ""}
    </section></div>`;
}

export async function cropAvatarFile(file: File): Promise<string> {
  if (
    file.size > 5 * 1024 * 1024 ||
    !["image/jpeg", "image/png", "image/webp"].includes(file.type)
  ) {
    throw new Error("Choose a JPEG, PNG or WebP up to 5 MB.");
  }
  const image = await createImageBitmap(file);
  const side = Math.min(image.width, image.height);
  const canvas = document.createElement("canvas");
  canvas.width = 192;
  canvas.height = 192;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    image.close();
    throw new Error("Canvas image processing is unavailable.");
  }
  ctx.drawImage(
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
  return canvas.toDataURL("image/jpeg", 0.88);
}
