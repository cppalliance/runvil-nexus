// Run after npm run build with jsdom 26, like tests/interface.cjs.
const { JSDOM } = require("jsdom");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const read = path => fs.readFileSync("web/dist" + path, "utf8");
const index = JSON.parse(read("/docs/search.json"));
const origin = "http://localhost:18080";

async function guide(path) {
  const dom = new JSDOM(read(path + "index.html"), {
    url: origin + path,
    runScripts: "outside-only",
  });
  const { window } = dom;
  window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  window.fetch = async url => {
    assert.equal(url, "/docs/search.json");
    return { ok: true, json: async () => index };
  };
  const { document } = window;
  const stylesheet = document.querySelector("link[rel=stylesheet]");
  const css = read(new URL(stylesheet.href).pathname);
  const shell = fs.readFileSync("web/src/shell.css", "utf8").trim().replaceAll("\r", "");
  assert.ok(css.endsWith(shell + "\n") || css.endsWith(shell));
  assert.ok(read("/app.css").trim().endsWith(shell));
  for (const image of document.images) {
    assert.ok(image.width && image.height, image.src);
  }
  const preloads = document.querySelectorAll("link[rel=preload][as=font]");
  assert.equal(preloads.length, path === "/docs/" ? 3 : 2);
  for (const font of preloads) {
    const url = new URL(font.href);
    assert.ok(font.hasAttribute("crossorigin"));
    assert.match(url.pathname, /^\/docs\/static\/[a-f0-9]{16}-\w+\.woff2$/);
    assert.ok(css.includes(`url(${url.pathname})`));
    assert.ok(fs.statSync("web/dist" + url.pathname).isFile());
  }
  assert.doesNotMatch(css, /font-display:\s*swap/);
  window.eval(read(new URL(document.querySelector("script").src).pathname));
  await new Promise(resolve => window.addEventListener("load", resolve));
  return window.document;
}

async function test() {
  const home = await guide("/docs/");
  assert.ok(home.querySelector(".cover + #about + #chapters"));
  assert.equal(home.querySelector(".ctas .act").hash, "#about");
  const pages = new Map([["/docs/", home]]);
  const cards = home.querySelectorAll(".card");
  assert.equal(cards.length, 12);
  for (const filter of home.querySelectorAll("[data-filter]")) {
    filter.click();
    const visible = home.querySelectorAll(".card:not([hidden])");
    assert.ok(visible.length);
    assert.equal(visible.length, Number(home.querySelector("sup").textContent));
    for (const card of visible) {
      if (filter.dataset.filter !== "-1")
        assert.equal(card.dataset.group, filter.dataset.filter);
    }
  }
  home.querySelector("[data-theme-switch]").click();
  assert.equal(home.documentElement.dataset.theme, "light");
  await home.querySelector("[data-find]").onclick();
  const search = home.querySelector("#finder input");
  assert.equal(home.querySelectorAll("#results a").length, cards.length);
  search.value = "Skillgate";
  search.oninput();
  assert.match(home.querySelector("#results a").href, /learning-from-transcripts/);
  search.value = "What to Steal";
  search.oninput();
  assert.match(home.querySelector("#results").textContent, /pipeline/);
  const heroes = new Set([home.querySelector(".cover img").src]);
  for (const card of cards) {
    const doc = await guide(card.pathname);
    pages.set(card.pathname, doc);
    const one = selector => doc.querySelector(selector);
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
    assert.equal(doc.querySelectorAll("#contents[open] a").length, cards.length + 1);
    one("#contents button").click();
    one("[data-section]").click();
    assert.ok(one('#contents[open] a[href="#example"]'));
  }
  assert.equal(pages.size, 13);
  assert.equal(heroes.size, pages.size);
  function check(url) {
    assert.equal(url.origin, origin);
    if (url.pathname === "/") return;
    const doc = pages.get(url.pathname);
    if (doc) {
      if (url.hash) assert.ok(doc.getElementById(url.hash.slice(1)), url.href);
    } else {
      assert.ok(fs.statSync("web/dist" + url.pathname).isFile(), url.href);
    }
  }
  for (const doc of pages.values()) {
    assert.equal(doc.querySelector("header").outerHTML, home.querySelector("header").outerHTML);
    const ids = Array.from(doc.querySelectorAll("[id]"), node => node.id);
    assert.equal(ids.length, new Set(ids).size, doc.URL);
    for (const el of doc.querySelectorAll("a,img,script,link[rel=stylesheet]"))
      check(new URL(el.href || el.src));
  }
  for (const [, , link] of index) check(new URL(link, origin));
  for (const doc of pages.values()) doc.defaultView.close();
  console.log("Guide navigation, search, heroes, themes and chapter examples passed.");
}

test().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
