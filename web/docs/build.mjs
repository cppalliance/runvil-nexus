import { readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { extname } from "node:path";
import { createHash } from "node:crypto";
import { imageSize } from "image-size";
import MarkdownIt from "markdown-it";
import { chapters, groups } from "./chapters.mjs";

process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const dir = "dist/docs/";
const assets = new Map();
const text = (file) => readFileSync(file, "utf8").replaceAll("\r", "");
const write = (key, value) => {
  const file = key === "" || key.endsWith("/") ? key + "index.html" : key;
  mkdirSync(dir + file.slice(0, file.lastIndexOf("/") + 1), {
    recursive: true,
  });
  writeFileSync(dir + file, value);
  assets.set(key, file);
};
const copy = (key, source) => write(key, readFileSync(source));
const root = "/docs/";
// Only content-addressed files under static/ are served with immutable caching.
function versioned(name, data) {
  const hash = createHash("sha256").update(data).digest("hex").slice(0, 16);
  const key = `static/${hash}-${name}`;
  write(key, data);
  return root + key;
}
const vinnie = readFileSync("docs/vinnie.png");
let css = text("docs/guide.css").replace("url(vinnie.png)", `url(${versioned("vinnie.png", vinnie)})`);
const fonts = new Map();
for (const [font, style] of [
  ["inter", "normal"],
  ["manrope", "normal"],
  ["newsreader", "italic"],
]) {
  const base = "node_modules/@fontsource-variable/" + font + "/";
  const data = readFileSync(
    base + "files/" + font + "-latin-wght-" + style + ".woff2",
  );
  const url = versioned(font + ".woff2", data);
  fonts.set(font, url);
  css = css.replace(`url(${font}.woff2)`, `url(${url})`);
  copy(font + "-license.txt", base + "LICENSE");
}
const shell = text("src/shell.css");
writeFileSync("dist/workspace.jpg", readFileSync("../design/images/overview.jpg"));
writeFileSync("dist/app.css", text("src/app.css") + "\n" + text("src/workspace.css") + "\n" + shell);
const stylesheet = versioned("guide.css", css + "\n" + shell);
const script = versioned("guide.js", text("docs/guide.js"));
const preloads = (cls) =>
  [...fonts]
    .filter(([name]) => name !== "newsreader" || cls === "home")
    .map(
      ([, url]) =>
        `<link rel="preload" as="font" type="font/woff2" href="${url}" crossorigin>`,
    )
    .join("\n");
const esc = (s) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const no = (i) => String(i).padStart(2, "0");
const arrows = {
  arrow: "M4 12h16m-6-6 6 6-6 6",
  back: "M20 12H4m6-6-6 6 6 6",
  out: "M6 18 18 6M7 6h11v11",
  down: "M5 9l7 7 7-7",
  top: "M5 15l7-7 7 7",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6",
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5",
  moon: "M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10Z",
  close: "M6 6l12 12M6 18 18 6",
  open: "M4 10V4h6m4 0h6v6M4 14v6h6m4 0h6v-6",
  menu: "M3 6h18M3 12h18M3 18h18",
  replay: "M4 10a8 8 0 1 1 2 8M4 4v6h6",
  book: "M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2",
};
const icon = (k) =>
  `<svg aria-hidden="true" class="icon ${k}" viewBox="0 0 24 24"><path d="${arrows[k]}"/></svg>`;
// Portrait slots in the original illustration coordinates, including repeated header avatars.
const portraits = {
  "information-model": [[1242, 484, 132, 142], [1620, 150, 79, 79]],
  "learning-from-transcripts": [[123, 580, 160, 158]],
  "research-and-review": [[255, 410, 100, 90], [1555, 130, 71, 65]],
  "research-in-context": [[193, 341, 62, 62]],
  "tools-and-experiments": [[772, 525, 76, 75]],
};
const illustrations = new Map();
for (const key of [
  "overview",
  "team",
  ...chapters.map((c) => c.image || c.slug),
]) {
  const file = "images/" + key + ".jpg";
  const data = readFileSync("../design/" + file);
  const { width, height } = imageSize(data);
  const slots = portraits[key];
  const path = slots ? `images/${key}.svg` : file;
  illustrations.set(key, { width, height, url: root + path });
  if (!slots) {
    write(file, data);
    continue;
  }
  write(path, `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs>
      <clipPath id="rounded" clipPathUnits="objectBoundingBox"><rect width="1" height="1" rx=".14"/></clipPath>
      <image id="vinnie" width="80" height="80" clip-path="url(#rounded)" href="data:image/png;base64,${vinnie.toString("base64")}"/>
    </defs>
    <image width="${width}" height="${height}" href="data:image/jpeg;base64,${data.toString("base64")}"/>
    ${slots.map(([x, y, w, h]) => `<use href="#vinnie" transform="translate(${x} ${y}) scale(${w / 80} ${h / 80})"/>`).join("\n")}
  </svg>`);
}
function photo(key, alt, attr = "") {
  const { width, height, url } = illustrations.get(key);
  return `<img width="${width}" height="${height}" src="${url}" alt="${esc(alt)}" ${attr}>`;
}
const files = new Set(
  readdirSync("../design").filter((name) => name.endsWith(".md")),
);
const source = (key) => {
  const name = key + ".md";
  if (!files.delete(name)) throw Error("Missing or duplicate " + name);
  return text("../design/" + name);
};
const index = source("README");
const search = [];
const md = MarkdownIt({ html: false, typographer: true });
const slugify = (s) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
const paths = new Map([["README.md", root]]);
for (const [i, c] of chapters.entries()) {
  c.path = root + c.slug + "/";
  paths.set(c.slug + ".md", c.path);
  c.n = no(i + 1);
  c.picture = c.image || c.slug;
  c.markdown = source(c.slug);
  c.title = c.markdown.match(/^# (.*)/)[1];
  c.minutes = Math.max(1, Math.ceil(c.markdown.split(/\s+/).length / 225));
  c.toc = [];
}
if (files.size) throw Error("Add a chapter for " + [...files].join(", "));
md.renderer.rules.link_open = (tokens, i, opts, env, self) => {
  const t = tokens[i],
    href = t.attrGet("href");
  if (!paths.has(href)) throw Error("Unexpected guide link: " + href);
  t.attrSet("href", paths.get(href));
  return self.renderToken(tokens, i, opts);
};
md.renderer.rules.table_open = () =>
  '<div class="table" tabindex="0" role="region" aria-label="Comparison table"><table>';
md.renderer.rules.table_close = () => "</table></div>";
md.renderer.rules.heading_open = (tokens, i, opts, c, self) => {
  const token = tokens[i],
    title = tokens[i + 1].content;
  const id = slugify(title);
  token.attrSet("id", id);
  if (c.toc && token.tag === "h2") c.toc.push({ title, id });
  return self.renderToken(tokens, i, opts);
};
const brand = `<a class="wordmark" href="/" aria-label="Runvil Nexus home"><i></i>runvil <span>/</span> <b>nexus</b></a>`;
const header = `<header id="header"><div class="bar">
  ${brand}<a href="/docs/" class="docs-home">Docs</a>
  <button class="lookup" data-find aria-label="Search the guide">${icon("search")}<span>Search the guide</span><kbd>/</kbd></button>
  <button class="square" data-theme-switch aria-label="Switch color theme">${icon("sun")}${icon("moon")}</button>
  <a class="launch" href="/">Open Nexus ${icon("out")}</a>
</div></header>`;
const find = `<dialog id="finder" aria-label="Search the guide"><div class="search-bar">${icon("search")}<input type="search" placeholder="Search the guide…" autocomplete="off" aria-label="Search chapters"><button class="square" data-close aria-label="Close">${icon("close")}</button></div><div id="results" aria-live="polite"></div></dialog>`;
// The same binary can run on localhost, an IP address or a custom domain.
function metadata(title, description, path) {
  const image = "@@ORIGIN@@/social-preview.jpg";
  const alt = "Runvil’s running anvil racing toward a futuristic city at sunrise.";
  return `<meta name="description" content="${esc(description)}">
<link rel="canonical" href="@@ORIGIN@@${path}">
<link rel="icon" href="/favicon.ico?v=2" type="image/x-icon">
${[16, 32, 48].map(n => `<link rel="icon" type="image/png" sizes="${n}x${n}" href="/favicon-${n}.png?v=2">`).join("\n")}
<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
<meta name="application-name" content="Runvil Nexus">
<meta name="apple-mobile-web-app-title" content="Nexus">
<meta name="theme-color" content="#16181c" media="(prefers-color-scheme: dark)">
<meta name="theme-color" content="#fffefa" media="(prefers-color-scheme: light)">
<meta property="og:site_name" content="Runvil Nexus">
<meta property="og:type" content="${path.startsWith("/docs/") && path !== "/docs/" ? "article" : "website"}">
<meta property="og:url" content="@@ORIGIN@@${path}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:image" content="${image}">
<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${alt}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${image}">
<meta name="twitter:image:alt" content="${alt}">`;
}

writeFileSync("dist/index.html", text("src/index.html").replace("<!-- nexus-metadata -->", metadata(
  "Runvil Nexus",
  "Meet your team, manage access and explore how developers share research and review each other’s agent conversations.",
  "/",
)));

const page = (title, description, content, cls, path = root) => `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark light"><title>${esc(title)} · Runvil Nexus</title>
${metadata(title + " · Runvil Nexus", description, path)}
${preloads(cls)}
<link rel="stylesheet" href="${stylesheet}">
<script src="${script}"></script>
</head><body class="${cls}" id="top"><a class="skip" href="#main">Skip to content</a>
${header}${content}${find}
<footer><div class="bar">${brand}<a href="#top">Back to top ${icon("top")}</a></div></footer></body></html>`;
function navigation(c) {
  return `<nav aria-label="Chapters"><a class="index-link" href="/docs/#chapters">${icon("book")} All chapters</a>${groups
    .map(
      (name, i) =>
        `<h2 class="eyebrow">${name}</h2>${chapters
          .filter((ch) => ch.group === i)
          .map(
            (ch) =>
              `<a href="${ch.path}" ${ch === c ? 'aria-current="page"' : ""}><span>${ch.n}</span>${esc(ch.label)}</a>`,
          )
          .join("")}`,
    )
    .join("")}</nav>`;
}
function example(c) {
  const faces = {
    Vinnie: "vinnie",
    Michael: "michael",
    Alice: "alice",
    Maya: "maya",
  };
  return `<section class="example" id="example" aria-label="Interactive example">
 <div class="demo-top"><span class="eyebrow">Interactive example</span><span class="counter">01 / ${no(c.turns.length)}</span></div>
 <h2>${esc(c.example)}</h2><div aria-live="polite">
 ${c.turns
   .map(
     (
       [person, context, quote, action],
       i,
     ) => `<div class="turn" ${i ? "hidden" : ""}>
 <div class="by"><span aria-hidden="true" class="avatar ${faces[person] || "system"}">${faces[person] ? "" : "✦"}</span><div><strong>${person}</strong><small>${esc(context)}</small></div></div>
 <p>${esc(quote)}</p>
 <button class="act" data-step="${action ? i + 1 : 0}">${esc(action || "Play again")} ${icon(action ? "arrow" : "replay")}</button>
 </div>`,
   )
   .join("")}</div></section>`;
}
function chapterPage(c, i) {
  const body = c.markdown.replace(/^# .*\n+\[Runvil Nexus\].*\n+/, "");
  const parts = body.split(/(?=^## )/m);
  search.push([
    c.label,
    c.title,
    c.path,
    c.lead + " " + (parts[0].startsWith("## ") ? "" : parts[0]),
  ]);
  const html = parts
    .map((part) => {
      const fragment = md.render(part, c);
      const title = part.match(/^## (.*)/)?.[1];
      if (title)
        search.push([
          c.label,
          title,
          c.path + "#" + slugify(title),
          part.replace(/[#|*`_>]/g, " ").replace(/\s+/g, " "),
        ]);
      return fragment;
    })
    .join("");
  search.push([
    c.title,
    c.example,
    c.path + "#example",
    c.turns.flat().join(" "),
  ]);
  const links = [
    ...c.toc.slice(0, 1),
    { title: c.example, id: "example" },
    ...c.toc.slice(1),
  ];
  // Insert at the end of the first section, before the next major heading.
  const prose =
    c.toc.length > 1
      ? html.replace(`<h2 id="${c.toc[1].id}">`, (match) => example(c) + match)
      : html + example(c);
  const toc = `<nav aria-label="Page sections"><h2 class="eyebrow">On this page</h2>${links.map((l) => `<a href="#${l.id}">${esc(l.title)}</a>`).join("")}</nav>`;
  const step = (other, back) =>
    `<a href="${other?.path || "/docs/"}"><small>${back ? "Previous" : "Next"}</small><strong>${back ? icon("back") : ""}${esc(other?.label || "Guide overview")}${back ? "" : icon("arrow")}</strong></a>`;
  const nav = navigation(c);
  return page(
    c.title,
    c.lead,
    `<div class="mobile-nav"><button data-menu>${icon("menu")} Chapters</button><button data-section>On this page ${icon("down")}</button></div>
 <div class="layout">
 <aside class="rail">${nav}</aside>
 <main id="main" class="article">
 <div class="meta"><a href="/docs/#chapters">${groups[c.group]}</a><span>/</span> Chapter ${c.n}<span>·</span>${c.minutes} min read</div>
 <h1>${esc(c.title)}</h1><p class="lead">${esc(c.lead)}</p>
 <a class="plate" href="${illustrations.get(c.picture).url}" aria-label="Enlarge illustration">${photo(c.picture, c.alt, 'fetchpriority="high"')}${icon("open")}</a>
 <div class="prose">${prose}</div>
 <nav class="pager" aria-label="Continue reading">${step(chapters[i - 1], true)}${step(chapters[i + 1], false)}</nav>
 </main>
 <aside class="toc">${toc}<a class="try" href="#example">${icon("arrow")} Try the example</a><p>Design preview<br>Examples are simulated.</p></aside>
 </div>
 <dialog id="contents" aria-label="Guide navigation"><button class="square" data-close aria-label="Close">${icon("close")}</button><div></div></dialog>
 <dialog id="enlarge" aria-label="Full illustration"><button class="square" data-close aria-label="Close">${icon("close")}</button></dialog>`,
    "reader",
    c.path,
  );
}
const card = (c) => `<a class="card" href="${c.path}" data-group="${c.group}">
 <div class="thumb">${photo(c.picture, "", 'loading="lazy"')}</div>
 <div class="card-copy"><div class="meta">${c.n} <span>/</span> ${groups[c.group]}</div>
 <h3>${esc(c.title)}${icon("out")}</h3>
 <p>${esc(c.lead)}</p></div></a>`;
const intro = index.split("## Start here")[0].replace(/^# .*\n+/, "");
const ending = index.split("## How to read these documents")[1];
const landing = `<main id="main">
<section class="cover">${photo("overview", "Developers connected across a coastal city at sunset.", 'fetchpriority="high"')}
 <div class="width"><div class="hero-copy">
 <div class="eyebrow"><i></i> The Runvil Nexus field guide</div>
 <h1>Human judgment,<br><em>shared.</em></h1>
 <p>Bring a teammate’s hard-won insight into your own agent conversation, right when it can change the plan.</p>
 <div class="ctas"><a class="act" href="#about">Start reading ${icon("down")}</a><a class="browse" href="#chapters">Explore chapters ${icon("down")}</a></div>
 </div></div>
</section>
<section id="about" class="width introduction">
 <h2>Why the Nexus?</h2>
 <div class="prose">${md.render(intro)}</div>
</section>
<section id="chapters" class="width">
 <div class="chapter-head"><h2>Chapters <sup>${chapters.length}</sup></h2>
 <div class="filters" aria-label="Filter chapters">${["All", ...groups].map((g, i) => `<button aria-pressed="${i === 0}" data-filter="${i - 1}">${g}</button>`).join("")}</div></div>
 <div class="grid">${chapters.map(card).join("")}</div>
</section>
<section id="guide" class="width introduction">
 <h2>How to read this guide</h2>
 <div class="prose">${md.render(ending)}</div>
</section>
</main>`;
search.push(["Runvil Nexus", "Why the Nexus?", "/docs/#about", intro]);
search.push(["Runvil Nexus", "How to read this guide", "/docs/#guide", ending]);
write(
  "",
  page(
    "The field guide",
    "A design guide to sharing human judgment across a team of developers and their agents.",
    landing,
    "home",
  ),
);
chapters.forEach((c, i) => write(c.slug + "/", chapterPage(c, i)));
write("search.json", JSON.stringify(search));

const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "text/javascript",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".json": "application/json",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};
mkdirSync("dist/branding", { recursive: true });
const branding = readdirSync("docs/branding").sort().map(file => {
  const mime = types[extname(file)];
  if (!mime) throw Error("Unknown branding asset: " + file);
  writeFileSync("dist/branding/" + file, readFileSync("docs/branding/" + file));
  return `("/${file}", "${mime}", include_bytes!("branding/${file}")),`;
});
const routes = [...assets].map(
  ([key, file]) =>
    `"${key}" => ("${types[extname(file)]}", include_bytes!("docs/${file}").as_slice()),`,
);
writeFileSync(
  "dist/docs.rs",
  `const BRANDING: &[(&str, &str, &[u8])] = &[
  ${branding.join("\n  ")}
];
fn doc_asset(path: &str) -> Option<(&'static str,&'static [u8])> {
 Some(match path {
  ${routes.join("\n  ")}
  _ => return None,
 })
}`,
);
console.log(
  `Built ${chapters.length + 1} pages, ${search.length} search entries and ${assets.size} embedded files.`,
);
