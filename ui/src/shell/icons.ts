// Scope: Provide inline SVG provider brand marks and monochrome navigation/action icons.
// Excludes: Feature copy and provider setup steps belong to admin/provider-setup and auth/sign-in.

export const PROVIDER_NAMES: Record<string, string> = {
  github: "GitHub",
  "google-oauth2": "Google",
  apple: "Apple",
  windowslive: "Microsoft",
  facebook: "Facebook",
  operator: "Server console",
  local: "Local test",
};

export const logos: Record<string, string> = {
  github:
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 .7a11.5 11.5 0 0 0-3.64 22.41c.57.11.78-.25.78-.55v-2.14c-3.2.69-3.87-1.36-3.87-1.36-.52-1.33-1.28-1.68-1.28-1.68-1.04-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.02 1.76 2.68 1.25 3.34.95.1-.74.4-1.25.74-1.54-2.56-.29-5.25-1.28-5.25-5.69 0-1.26.45-2.29 1.18-3.09-.12-.29-.51-1.46.12-3.05 0 0 .96-.31 3.16 1.18a10.95 10.95 0 0 1 5.75 0c2.19-1.49 3.16-1.18 3.16-1.18.63 1.59.24 2.76.12 3.05.73.8 1.18 1.83 1.18 3.09 0 4.42-2.7 5.4-5.27 5.68.41.36.78 1.06.78 2.14v3.15c0 .3.21.67.79.55A11.5 11.5 0 0 0 12 .7Z"/></svg>',
  "google-oauth2":
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285f4" d="M22.6 12.25c0-.78-.07-1.52-.2-2.25H12v4.26h5.95a5.1 5.1 0 0 1-2.2 3.33v2.76h3.56c2.09-1.92 3.29-4.75 3.29-8.1Z"/><path fill="#34a853" d="M12 23c2.97 0 5.46-.98 7.31-2.65l-3.56-2.76c-.99.67-2.25 1.07-3.75 1.07-2.87 0-5.3-1.94-6.17-4.55H2.15v2.85A11 11 0 0 0 12 23Z"/><path fill="#fbbc05" d="M5.83 14.11a6.64 6.64 0 0 1 0-4.22V7.04H2.15a11.1 11.1 0 0 0 0 9.92Z"/><path fill="#ea4335" d="M12 5.34c1.62 0 3.07.56 4.22 1.65l3.14-3.14A10.57 10.57 0 0 0 12 1a11 11 0 0 0-9.85 6.04l3.68 2.85C6.7 7.28 9.13 5.34 12 5.34Z"/></svg>',
  facebook:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#1877f2"/><path fill="white" d="M13.7 23v-8.6h2.8l.4-3.2h-3.2V9.1c0-1 .3-1.6 1.65-1.6H17V4.61c-.37-.05-1.4-.15-2.53-.15-2.58 0-4.3 1.58-4.3 4.44v2.3H7.3v3.2h2.87V23Z"/></svg>',
  windowslive:
    '<svg viewBox="0 0 20 20" aria-hidden="true"><path fill="#f35325" d="M0 0h9v9H0z"/><path fill="#81bc06" d="M11 0h9v9h-9z"/><path fill="#05a6f0" d="M0 11h9v9H0z"/><path fill="#ffba08" d="M11 11h9v9h-9z"/></svg>',
  apple:
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16.8.8c.1 1.2-.5 2.6-1.3 3.6-.9 1-2 1.6-3.2 1.5-.2-1.2.5-2.7 1.3-3.5.8-.9 2.1-1.6 3.2-1.6ZM20.7 8.4a5 5 0 0 0 .7 8.9c-.3 1-1.1 2.6-2 3.8-1 1.5-2 2.6-3.6 2.5-1.4 0-2-1-3.9-1s-2.5.9-3.9 1c-1.5 0-2.6-1.4-3.6-2.8-2.2-3.3-4-9.4-.9-13C4.9 6.1 7 5.5 9 6.2c1 .3 2.2.9 3 .9.7 0 2.1-.7 3.5-1 1.9-.3 3.9.5 5.2 2.3Z"/></svg>',
};

export const PROVIDER_CHOICES: readonly string[] = Object.keys(logos);

const ICON_PATHS: Record<string, string> = {
  home: "M3 11L12 3L21 11V21H15V14H9V21H3Z",
  inbox: "M3 5H21V19H3Z M3 6L12 13L21 6",
  people:
    "M16 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2M13 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M17 4a3.5 3.5 0 0 1 0 7m1 4q3 1 3 4v2",
  admin: "M12 2 3 5v6q0 7 9 11 9-4 9-11V5ZM8 12l3 3 5-6",
  account: "M20 21a8 7 0 0 0-16 0M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
  sun: "M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5",
  moon: "M21 13a9 9 0 1 1-10-10 9 9 0 1 0 10 10Z",
  refresh: "M20 11a8 8 0 1 0-2 7M20 4v7h-7",
  exit: "M10 4H4v16h6M9 12h12m-5-5 5 5-5 5",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0M15 15l6 6",
  key: "M10 15a5 5 0 1 1-2-2L19 2l3 3-3 3-2-2-2 2 2 2-3 3-1-1Z",
  close: "M6 6l12 12M6 18 18 6",
  check: "M4 12l5 5L20 6",
  invitations: "M3 5h18v14H3zM3 6l9 7 9-7",
  copy: "M9 9h12v12H9zM15 6V3H3v12h3",
  restore: "M4 10a8 8 0 1 1 2 8M4 4v6h6",
};

export function icon(id: string): string {
  return (
    '<svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="' +
    (ICON_PATHS[id] ?? "") +
    '"/></svg>'
  );
}

export function providerLabel(slug: string): string {
  return PROVIDER_NAMES[slug] ?? slug;
}
