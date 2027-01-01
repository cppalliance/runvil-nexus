// Scope: Read, toggle, and persist the browser light/dark color theme preference.
// Excludes: Layout styling belongs to stylesheets; header markup belongs to app startup.

export type Theme = "dark" | "light";

const STORAGE_KEY = "nexus-theme";

export function loadTheme(): Theme {
  const stored = localStorage.getItem(STORAGE_KEY);
  const initial: Theme =
    stored === "light" || stored === "dark"
      ? stored
      : matchMedia("(prefers-color-scheme: light)").matches
        ? "light"
        : "dark";
  document.documentElement.dataset.theme = initial;
  return initial;
}

export function toggleTheme(current: Theme): Theme {
  const next: Theme = current === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  localStorage.setItem(STORAGE_KEY, next);
  return next;
}
