// Scope: Drive administrator member-decision confirmation dialogs and pending-login transfer prompts.
// Excludes: Rendering the People directory table belongs to people/directory.

import type { Person } from "../transport/schemas";
import { confirmDialog, escapeHtml } from "../shell/dom";
import { providerLabel } from "../shell/icons";

export const MEMBER_ACTIONS: Record<string, string> = {
  approve: "Approve",
  reject: "Decline",
  disable: "Remove",
  grant: "Grant operator access to",
  revoke: "Revoke operator access for",
  restore: "Restore for review",
};

const ACTION_REASONS: Record<string, string> = {
  grant:
    "This member can invite people who will be approved after verifying the invited address. Only administrators manage accounts and settings.",
  revoke:
    "This removes invitation permission and revokes their unused invitations.",
  disable:
    "All sessions will end. Linked logins will be blocked. The account record will remain.",
  approve: "This person will be able to see the member directory.",
  restore: "The account will be pending until you approve it.",
};

const ACTION_OUTCOMES: Record<string, string> = {
  grant: "Operator granted",
  revoke: "Operator revoked",
  approve: "Approved",
  disable: "Access removed",
  restore: "Returned to pending",
};

export async function confirmDeclineMember(
  dialog: HTMLDialogElement,
  person: Person,
  save: (path: string, data: unknown, message: string) => Promise<void>,
): Promise<void> {
  dialog.innerHTML = `<form method="dialog">
    <h2 id="confirm-title">Decline ${escapeHtml(person.name)}?</h2>
    <p>${escapeHtml(person.email || "Account #" + String(person.id))} · Both options end all sessions and record the decision in Recent activity.</p>
    <label class="policy"><input type="radio" name="decision" value="reject" checked>
      <span><b>Keep blocked</b><small>Keep a tombstone and block these logins until you restore the account for review.</small></span></label>
    <label class="policy"><input type="radio" name="decision" value="reject_delete">
      <span><b>Delete permanently</b><small>Erase the profile and release all linked logins. They can register again under current rules. This cannot be undone.</small></span></label>
    <div class="flex end actions"><button type="submit" autofocus value="cancel">Cancel</button><button type="submit" class="danger secondary" value="yes">Decline and block</button></div>
  </form>`;
  const form = dialog.querySelector("form");
  const submit = form?.querySelector<HTMLButtonElement>('button[value="yes"]');
  const isDeleting = (): boolean =>
    form?.querySelector<HTMLInputElement>('[value="reject_delete"]')?.checked ===
    true;
  if (form && submit) {
    form.onchange = () => {
      submit.textContent = isDeleting()
        ? "Decline and delete"
        : "Decline and block";
    };
  }
  dialog.returnValue = "";
  dialog.showModal();
  await new Promise<void>((resolve) => {
    dialog.onclose = () => resolve();
  });
  if (dialog.returnValue !== "yes") return;
  const erase = isDeleting();
  await save(
    "/api/v1/admin/users/" + String(person.id),
    { action: erase ? "reject_delete" : "reject", revision: person.revision },
    erase
      ? "Request declined and account deleted."
      : "Request declined and login blocked.",
  );
}

export async function confirmMemberAction(
  dialog: HTMLDialogElement,
  person: Person | undefined,
  action: string,
  save: (path: string, data: unknown, message: string) => Promise<void>,
): Promise<void> {
  if (person && action === "reject") {
    return confirmDeclineMember(dialog, person, save);
  }
  const title = MEMBER_ACTIONS[action];
  const reason = ACTION_REASONS[action];
  if (!person || !title || !reason) {
    throw new Error("Unknown member or action.");
  }
  const confirmLabel =
    action === "grant"
      ? "Grant permission"
      : action === "revoke"
        ? "Revoke permission"
        : title;
  const ok = await confirmDialog(
    dialog,
    title + " " + person.name + "?",
    (person.email || "Account #" + String(person.id)) + " · " + reason,
    confirmLabel,
  );
  if (!ok) return;
  await save(
    "/api/v1/admin/users/" + String(person.id),
    { action, revision: person.revision },
    person.name + " · " + (ACTION_OUTCOMES[action] ?? title),
  );
}

export async function confirmLoginTransfer(
  dialog: HTMLDialogElement,
  person: Person | undefined,
  provider: string,
  beginTransfer: (
    provider: string,
    transfer: { id: number; revision: number },
  ) => Promise<void>,
): Promise<void> {
  if (!person?.revision || !person.providers?.includes(provider)) {
    throw new Error("Refresh People and try again.");
  }
  const name = providerLabel(provider);
  const ok = await confirmDialog(
    dialog,
    `Transfer ${name} login to administrator?`,
    `Only continue if this is your own ${name} account. Sign in with the login used by ${person.name} (#${person.id}). It will grant full administrator access. Pending sessions will end. ${person.providers.length === 1 ? "The pending profile will be deleted." : "Other logins will remain pending."} Your administrator profile stays unchanged.`,
    `Verify with ${name}`,
  );
  if (!ok) return;
  await beginTransfer(provider, { id: person.id, revision: person.revision });
}
