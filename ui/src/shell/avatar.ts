// Scope: Render rounded-rectangle member avatars (23% radius) and clean up broken portrait images.
// Excludes: Uploading and cropping new portraits belongs to account/account.

import type { Person } from "../transport/schemas";
import { escapeHtml } from "./dom";

export function renderAvatar(person: Pick<Person, "name" | "avatar">): string {
  const initials = person.name
    .trim()
    .split(/\s+/u)
    .slice(0, 2)
    .map((part) => Array.from(part)[0] ?? "")
    .join("")
    .toUpperCase();
  return `<span class="avatar"><span>${escapeHtml(initials)}</span>${
    person.avatar
      ? `<img width="41" height="41" loading="lazy" referrerpolicy="no-referrer" alt="" src="${escapeHtml(person.avatar)}">`
      : ""
  }</span>`;
}

export function installAvatarFallback(): void {
  document.addEventListener(
    "error",
    (event) => {
      if (
        event.target instanceof HTMLImageElement &&
        event.target.closest(".avatar")
      ) {
        event.target.remove();
      }
    },
    true,
  );
}
