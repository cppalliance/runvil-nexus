const root = document.documentElement;
try {
  const saved = localStorage.getItem("nexus-theme");
  if (
    saved === "light" ||
    (!saved && window.matchMedia?.("(prefers-color-scheme: light)").matches)
  )
    root.dataset.theme = "light";
} catch {}
const one = (selector) => document.querySelector(selector);
const all = (selector) => Array.from(document.querySelectorAll(selector));
document.addEventListener("DOMContentLoaded", () => {
  one("[data-theme-switch]").onclick = () => {
    const theme = root.dataset.theme === "light" ? "dark" : "light";
    root.dataset.theme = theme;
    try {
      localStorage.setItem("nexus-theme", theme);
    } catch {}
  };
  for (const dialog of all("dialog")) {
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog || e.target.closest("[data-close],a"))
        dialog.close();
    });
  }
  setupFinder();
  const filters = all("[data-filter]");
  for (const button of filters)
    button.onclick = () => {
      for (const item of filters)
        item.setAttribute("aria-pressed", String(item === button));
      const group = button.dataset.filter;
      for (const card of all(".card"))
        card.hidden = group !== "-1" && group !== card.dataset.group;
      one(".chapter-head sup").textContent = all(".card:not([hidden])").length;
    };
  if (one(".article")) setupChapter();
});
function setupChapter() {
  const turns = all(".turn");
  for (const button of all("[data-step]"))
    button.onclick = () => {
      const index = Number(button.dataset.step);
      turns.forEach((turn, i) => (turn.hidden = i !== index));
      one(".counter").textContent = [index + 1, turns.length]
        .map((n) => String(n).padStart(2, "0"))
        .join(" / ");
      turns[index].querySelector("button").focus({ preventScroll: true });
    };
  const zoom = one("#enlarge");
  one(".plate").onclick = (e) => {
    if (e.ctrlKey || e.shiftKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    if (!zoom.querySelector("img")) zoom.append(one(".plate img").cloneNode());
    zoom.showModal();
  };
  const contents = one("#contents");
  function openNav(selector) {
    contents
      .querySelector("div")
      .replaceChildren(one(selector).cloneNode(true));
    contents.showModal();
  }
  one("[data-menu]").onclick = () => openNav(".rail nav");
  one("[data-section]").onclick = () => openNav(".toc nav");
  const links = all(".toc nav a");
  const headings = links.map((link) =>
    document.getElementById(link.hash.slice(1)),
  );
  let active;
  function markSection() {
    const threshold =
      one("header").offsetHeight + one(".mobile-nav").offsetHeight + 50;
    const index =
      window.scrollY + innerHeight >= root.scrollHeight - 2
        ? links.length - 1
        : headings.findLastIndex(
            (h) => h.getBoundingClientRect().top <= threshold,
          );
    const next = links[index];
    if (active !== next) {
      active?.removeAttribute("aria-current");
      active = next;
      active?.setAttribute("aria-current", "location");
    }
  }
  window.addEventListener("scroll", markSection, { passive: true });
  window.addEventListener("resize", markSection);
  window.addEventListener("load", markSection);
  markSection();
}
function setupFinder() {
  const finder = one("#finder"),
    input = one("#finder input"),
    results = one("#results");
  let rows;
  function status(message) {
    const p = document.createElement("p");
    p.textContent = message;
    results.replaceChildren(p);
  }
  function show() {
    if (!rows) return;
    const terms = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const hits = [];
    for (const [label, title, url, body] of rows) {
      if (!terms.length && url.includes("#")) continue;
      const text = (label + " " + title + " " + body).toLowerCase();
      if (!terms.every((word) => text.includes(word))) continue;
      const score = terms.reduce(
        (sum, t) =>
          sum +
          (title.toLowerCase().includes(t) ? 4 : 0) +
          (label.toLowerCase().includes(t) ? 2 : 0),
        0,
      );
      hits.push({ label, title, url, score });
    }
    if (!hits.length)
      return status("No matches. Try a name, a tool or a phrase.");
    results.replaceChildren(
      ...hits
        .sort((a, b) => b.score - a.score)
        .slice(0, 24)
        .map((hit) => {
          const link = document.createElement("a"),
            label = document.createElement("small");
          label.textContent = hit.label;
          link.href = hit.url;
          link.append(label, hit.title);
          return link;
        }),
    );
    results.scrollTop = 0;
  }
  async function open() {
    finder.showModal();
    input.focus();
    input.select();
    if (!rows) {
      status("Loading chapters…");
      try {
        const response = await fetch("/docs/search.json");
        if (!response.ok) throw Error();
        rows = await response.json();
      } catch {
        return status("Couldn’t load the guide. Close search and try again.");
      }
    }
    show();
  }
  one("[data-find]").onclick = open;
  input.oninput = show;
  finder.onkeydown = (e) => {
    if (e.key === "Enter" && e.target === input) {
      e.preventDefault();
      results.querySelector("a")?.click();
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const items = [input, ...results.querySelectorAll("a")];
      const i = items.indexOf(e.target) + (e.key === "ArrowDown" ? 1 : -1);
      items[(i + items.length) % items.length].focus();
    }
  };
  document.addEventListener("keydown", (e) => {
    if (one("dialog[open]") || e.altKey || e.repeat) return;
    if (
      e.key === "/" ||
      ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k")
    ) {
      e.preventDefault();
      open();
    }
  });
}
