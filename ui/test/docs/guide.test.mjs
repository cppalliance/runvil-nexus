import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const uiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const distDir = path.join(uiDir, "dist");
const readDist = (rel) => fs.readFileSync(path.join(distDir, rel), "utf8");
const searchIndex = JSON.parse(readDist("docs/search.json"));
const origin = "http://localhost:18080";

async function loadGuidePage(routePath) {
  const dom = new JSDOM(readDist(routePath.slice(1) + "index.html"), {
    url: origin + routePath,
    runScripts: "outside-only",
  });
  const { window } = dom;
  window.matchMedia = () => ({ matches: false });
  window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  window.fetch = async (url) => {
    assert.equal(url, "/docs/search.json");
    return { ok: true, json: async () => searchIndex };
  };
  const { document } = window;
  const stylesheet = document.querySelector("link[rel=stylesheet]");
  const css = readDist(new URL(stylesheet.href).pathname.slice(1));
  const shell = fs
    .readFileSync(path.join(uiDir, "src/shell/shell.css"), "utf8")
    .trim()
    .replaceAll("\r", "");
  assert.ok(css.endsWith(shell + "\n") || css.endsWith(shell));
  const appCss = readDist("app.css");
  assert.ok(appCss.includes(".wordmark") && appCss.includes(".docs-home"));

  for (const image of document.images) {
    assert.ok(image.width && image.height, image.src);
  }
  const preloads = document.querySelectorAll("link[rel=preload][as=font]");
  assert.equal(preloads.length, routePath === "/docs/" ? 3 : 2);
  for (const font of preloads) {
    const url = new URL(font.href);
    assert.ok(font.hasAttribute("crossorigin"));
    assert.match(url.pathname, /^\/docs\/static\/[a-f0-9]{16}-\w+\.woff2$/);
    assert.ok(css.includes(`url(${url.pathname})`));
    assert.ok(fs.statSync(path.join(distDir, url.pathname.slice(1))).isFile());
  }
  assert.doesNotMatch(css, /font-display:\s*swap/);
  window.eval(readDist(new URL(document.querySelector("script").src).pathname.slice(1)));
  await new Promise((resolve) => window.addEventListener("load", resolve));
  return window.document;
}

describe("field guide docs", () => {
  it("verifies navigation, search, heroes, themes, and interactive examples", async () => {
    const home = await loadGuidePage("/docs/");
    assert.ok(home.querySelector(".cover + #about + #chapters"));
    assert.equal(home.querySelector(".ctas .act").hash, "#about");
    const pages = new Map([["/docs/", home]]);
    const cards = home.querySelectorAll(".card");
    assert.equal(cards.length, 12);

    for (const filter of home.querySelectorAll("[data-filter]")) {
      filter.click();
      const visible = home.querySelectorAll(".card:not([hidden])");
      assert.ok(visible.length);
      assert.equal(
        visible.length,
        Number(home.querySelector("sup").textContent),
      );
      for (const card of visible) {
        if (filter.dataset.filter !== "-1") {
          assert.equal(card.dataset.group, filter.dataset.filter);
        }
      }
    }

    home.querySelector("[data-theme-switch]").click();
    assert.equal(home.documentElement.dataset.theme, "light");
    await home.querySelector("[data-find]").onclick();
    const search = home.querySelector("#finder input");
    assert.equal(home.querySelectorAll("#results a").length, cards.length);
    search.value = "Skillgate";
    search.oninput();
    assert.match(
      home.querySelector("#results a").href,
      /learning-from-transcripts/,
    );
    search.value = "What to Steal";
    search.oninput();
    assert.match(home.querySelector("#results").textContent, /pipeline/);

    const heroes = new Set([home.querySelector(".cover img").src]);
    for (const card of cards) {
      const doc = await loadGuidePage(card.pathname);
      pages.set(card.pathname, doc);
      const one = (selector) => doc.querySelector(selector);
      heroes.add(one(".plate img").src);
      assert.equal(one(".rail [aria-current]").pathname, card.pathname);
      const turns = doc.querySelectorAll(".turn");
      assert.ok(turns.length > 1);
      for (const turn of turns) {
        assert.equal(one(".turn:not([hidden])"), turn);
        turn.querySelector("button").click();
      }
      assert.equal(one(".turn:not([hidden])"), turns[0]);
      one(".plate").click();
      assert.equal(one("#enlarge[open] img").src, one(".plate img").src);
      one("#enlarge button").click();
      one("[data-menu]").click();
      assert.equal(
        doc.querySelectorAll("#contents[open] a").length,
        cards.length + 1,
      );
      one("#contents button").click();
      one("[data-section]").click();
      assert.ok(one('#contents[open] a[href="#example"]'));
    }

    assert.equal(pages.size, 13);
    assert.equal(heroes.size, pages.size);

    function checkUrl(url) {
      assert.equal(url.origin, origin);
      if (url.pathname === "/") return;
      const doc = pages.get(url.pathname);
      if (doc) {
        if (url.hash) {
          assert.ok(doc.getElementById(url.hash.slice(1)), url.href);
        }
      } else {
        assert.ok(
          fs.statSync(path.join(distDir, url.pathname.slice(1))).isFile(),
          url.href,
        );
      }
    }

    for (const doc of pages.values()) {
      assert.equal(
        doc.querySelector("header").outerHTML,
        home.querySelector("header").outerHTML,
      );
      const ids = Array.from(doc.querySelectorAll("[id]"), (node) => node.id);
      assert.equal(ids.length, new Set(ids).size, doc.URL);
      for (const el of doc.querySelectorAll(
        "a,img,script,link[rel=stylesheet]",
      )) {
        checkUrl(new URL(el.href || el.src));
      }
    }
    for (const [, , link] of searchIndex) checkUrl(new URL(link, origin));
    for (const doc of pages.values()) doc.defaultView.close();
  });
});
