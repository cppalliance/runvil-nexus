import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
} from "@codemirror/view";
import { history, historyKeymap, defaultKeymap } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import {
  syntaxHighlighting,
  defaultHighlightStyle,
} from "@codemirror/language";
import MarkdownIt from "markdown-it";
import {
  House,
  Inbox,
  Users,
  Upload,
  FileText,
  ChevronRight,
  MessageSquare,
  Clock3,
  Send,
  X,
  Lock,
  Share2,
  Check,
  Plus,
  ArrowLeft,
  CloudOff,
  Wifi,
  BookOpen,
  RotateCcw,
  FilePlus2,
  ArrowUpRight,
  MessagesSquare,
  Paperclip,
  Eye,
} from "lucide";
const icons = {
  House,
  Inbox,
  Users,
  Upload,
  FileText,
  ChevronRight,
  MessageSquare,
  Clock3,
  Send,
  X,
  Lock,
  Share2,
  Check,
  Plus,
  ArrowLeft,
  CloudOff,
  Wifi,
  BookOpen,
  RotateCcw,
  FilePlus2,
  ArrowUpRight,
  MessagesSquare,
  Paperclip,
  Eye,
};
const $ = (s) => document.querySelector(s),
  shell = $("#shell"),
  modal = $("dialog");
const icon = (k) =>
  k
    ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[
        k
      ][2]
        .map(
          ([tag, attrs]) =>
            `<${tag} ${Object.entries(attrs)
              .map(([k, v]) => k + '="' + v + '"')
              .join(" ")}/>`,
        )
        .join("")}</svg>`
    : "";
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
const md = new MarkdownIt({ html: false });
md.renderer.rules.image = (ts, i) => esc(ts[i].content);
md.renderer.rules.link_open = () => '<span class="accent">';
md.renderer.rules.link_close = () => "</span>";
const names = ["Vinnie", "Michael", "Alice", "Maya"];
let me = 0,
  page = "home",
  mode = "preview",
  current = 0,
  version = null,
  partner = 1,
  side = false,
  connected = true,
  editor,
  timer,
  quote = "";
const live = new Set([0, 1, 3]),
  seen = new Set(),
  drafts = {};
const av = (id, dot = false) =>
  `<span aria-hidden="true" class="av a${id} ${dot && connected ? (live.has(id) ? "online" : "away") : ""}"></span>`;
const button = (act, title, k, cls = "", id = "") =>
  `<button type="button" class="${cls}" data-act="${act}" data-id="${id}">${icon(k)}${title}</button>`;
const mini = (act, k, title, id = "") =>
  `<button type="button" data-act="${act}" data-id="${id}" aria-label="${title}" title="${title}">${icon(k)}</button>`;
const plan = `# Customer ID migration

We’re moving the public API to a single identifier. A staged rollout will give clients time to update.

## Proposed change

Remove the old customer ID in the next release. Use the canonical ID in all new responses.

> Keep the migration reversible until we know which clients still depend on the old field.

## Release checklist

- Update the parser and the generated schema.
- Run the compatibility suite against archived payloads.
- Send the release note to client maintainers.`;
const evidence = `# Legacy client audit

I replayed the last three releases against the proposed payload. The oldest desktop client still reads the original customer ID.

## What breaks

Without the field, version 2.4 opens an empty account. The server reports success.

## Recommendation

Keep both identifiers for one release. Log use of the legacy field and remove it only after we see no traffic.`;
function doc(owner, name, text, age) {
  return {
    owner,
    name,
    text,
    age,
    history: [{ text, note: "Imported" }],
    pubs: [],
  };
}
let docs = [
  doc(
    0,
    "release-notes.md",
    "# Release notes\n\n## Next release\n\n- Update the API examples.\n- Document the migration window.",
    "Yesterday",
  ),
  doc(0, "migration-plan.md", plan, "4 min ago"),
  doc(1, "client-audit.md", evidence, "12 min ago"),
  doc(
    3,
    "review-checklist.md",
    "# Before merging\n\n- Test with a previous client.\n- Check the rollback path.\n- Record the decision.",
    "1 hr ago",
  ),
];
const events = [],
  dms = [
    {
      from: 1,
      to: 0,
      text: "I found an older client in the archive. Can you share the migration plan?",
      time: "9:26 AM",
      read: false,
    },
  ];
function publish(i, to, note, time = "Just now") {
  const d = docs[i],
    rev = d.history.length;
  const pub = { rev, to, note, time, messages: [] };
  d.pubs.push(pub);
  events.unshift({ i, pub });
  return pub;
}
publish(3, [0, 1, 2], "A short checklist for the next release.", "1 hr ago");
publish(
  2,
  [0, 2, 3],
  "One older desktop client still needs the original ID.",
  "12 min ago",
);
function toast(msg, person) {
  clearTimeout(timer);
  const t = $("#toast");
  t.innerHTML =
    esc(msg) +
    (person == null ? "" : button("dm", "Open", "ArrowUpRight", "", person));
  t.hidden = false;
  timer = setTimeout(() => (t.hidden = true), 4400);
}
function unread(id) {
  return dms.filter(
    (m) => !m.read && m.to === me && (id == null || m.from === id),
  ).length;
}
const badge = (n) => (n ? `<span class="badge">${n}</span>` : "");
const fileIcon = `<span class="file">${icon("FileText")}</span>`;
function roster(only = false) {
  const sorted = [0, 1, 2, 3]
    .filter((i) => i !== me)
    .sort((a, b) => Number(live.has(b)) - Number(live.has(a)));
  const row = (i) =>
    `<button class="person ${only && partner === i ? "on" : ""}" data-act="dm" data-id="${i}" aria-label="Message ${names[i]}">${av(i, true)}<span class="grow"><strong>${names[i]}</strong><small>${!connected ? "Status unknown" : live.has(i) ? "Online" : "Offline"}</small></span>${badge(unread(i)) || icon("MessageSquare")}</button>`;
  return `<aside class="roster rail">${
    only
      ? '<p class="kicker">Direct messages</p>' + sorted.map(row).join("")
      : `<p class="kicker">${connected ? "Online · " + sorted.filter((i) => live.has(i)).length : "People"}</p>${sorted
          .filter((i) => live.has(i))
          .map(row)
          .join("")}<hr><p class="kicker">Offline</p>${sorted
          .filter((i) => !live.has(i))
          .map(row)
          .join(
            "",
          )}<hr><p class="note">Choose a teammate to send a private message, even when they’re offline.</p>`
  }</aside>`;
}
function home() {
  const mine = docs
    .map((d, i) => ({ ...d, i }))
    .filter((d) => d.owner === me)
    .reverse();
  const shares = events.filter((e) => e.pub.to.includes(me));
  const files = mine
    .map(
      (d) =>
        `<button data-act="doc" data-id="${d.i}" class="row">${fileIcon}<span class="grow"><strong>${esc(d.name)}</strong><small>${d.history.length} snapshot${d.history.length === 1 ? "" : "s"} · ${d.age}</small></span><span class="line file-state ${d.pubs.length ? "published" : "muted"}">${d.pubs.length ? icon("Users") + "Shared v" + d.pubs.at(-1).rev : icon("Lock") + "Private"}</span>${icon("ChevronRight")}</button>`,
    )
    .join("");
  const feed = shares
    .map(
      ({ i, pub }) =>
        `<div class="feed">${av(docs[i].owner)}<div class="grow"><strong>${names[docs[i].owner]} <span class="muted" style="font-weight:430">shared a revision with you</span></strong><p>${esc(pub.note)}</p>${button("read", esc(docs[i].name) + " · v" + pub.rev, "FileText", "", i + ":" + pub.rev)}</div><time>${pub.time}</time></div>`,
    )
    .join("");
  return `<div class="home"><div class="desk"><div class="line between"><h1>My workspace</h1>${button("new", "New file", "Plus", "soft")}</div>
 <div class="hero"><h2>Drop a Markdown file</h2><p>Open a private draft. Choose who sees it when you’re ready.</p><div class="line">${button("pick", "Choose file", "Upload", "gold") + button("sample", "Try a sample", "FilePlus2")}</div></div>
 <section><div class="line"><h2>Recent files</h2><small>${mine.length}</small></div>${files ? '<div class="box">' + files + "</div>" : '<p class="muted">Your first file will appear here.</p>'}</section>
 <section><div class="line"><h2>Shared with me</h2><small>${shares.length}</small></div>${feed || '<p class="muted">When someone shares a revision, you’ll see it here.</p>'}</section>
 </div>${roster()}</div>`;
}
function thread(dm = false) {
  const messages = dm
    ? dms.filter(
        (m) =>
          (m.to === partner && m.from === me) ||
          (m.from === partner && m.to === me),
      )
    : version.messages;
  const offline = dm && connected && !live.has(partner);
  return `<aside class="thread rail"><div class="bar">${dm ? av(partner, true) : icon("MessagesSquare")}<div class="grow"><h2>${dm ? names[partner] : "Discussion"}</h2><small>${dm ? "Private · " + (!connected ? "Status unknown" : offline ? "Offline" : "Online") : "Shared with readers of v" + version.rev}</small></div>${dm ? "" : mini("close", "X", "Close discussion")}</div>
 <div class="messages">${messages.map((m) => `<div class="msg">${av(m.from)}<div class="grow"><b>${m.from === me ? "You" : names[m.from]}</b><time>${m.time}</time>${m.quote ? "<blockquote>" + esc(m.quote) + "</blockquote>" : ""}<p>${esc(m.text)}</p></div></div>`).join("") || `<div class="blank">${icon(dm ? "Lock" : "MessageSquare")}${dm ? "Only you and " + names[partner] + " can see these messages." : "Ask a question about this revision. Select text in the preview to quote a passage."}</div>`}</div>
 <form class="compose" id="send">${quote && !dm ? "<blockquote>" + esc(quote) + mini("unquote", "X", "Remove quote") + "</blockquote>" : ""}<textarea maxlength="4000" rows="3" aria-label="Message" placeholder="${dm ? "Message " + names[partner] : "Discuss revision " + version.rev}…" required></textarea><div class="line between">${!dm ? button("quote", "Quote selection", "Paperclip", "soft") : `<small>${offline ? "Delivered when they return" : "Direct message"}</small>`}<button class="gold" type="submit" ${connected ? "" : "disabled"}>${icon("Send")} Send</button></div></form></aside>`;
}
function work() {
  const d = docs[current],
    owner = d.owner === me,
    reading = !!version;
  const viewers =
    reading && connected
      ? [d.owner, ...version.to].filter(
          (i) =>
            i !== me &&
            live.has(i) &&
            seen.has(current + ":" + version.rev + ":" + i),
        )
      : [];
  const latest = d.pubs.findLast((p) => p.to.includes(me) || owner);
  return `<div class="work"><div class="paper">
 <div class="bar">${mini("home", "ArrowLeft", "Back to Home")}<h2>${esc(d.name)}</h2><small class="muted">${reading ? "v" + version.rev + " · " + names[d.owner] : "Private draft"}</small>
 <div class="viewers">${viewers.map((i) => `<button title="${names[i]} is viewing · Message" aria-label="Message ${names[i]}" data-act="dm" data-id="${i}">${av(i)}</button>`).join("")}</div>
 ${owner ? mini("history", "Clock3", "Version history") : ""}
 ${owner && !reading ? button("share", "Share", "Share2", "gold") : ""}
 ${reading ? button("discuss", version.messages.length || "Chat", "MessagesSquare", side ? "on" : "soft") : ""}</div>
 <div class="tools">${reading ? `<span class="line">${icon("Eye")} Read-only · v${version.rev}</span>${owner ? button("doc", "Edit draft", null, "soft push", current) : ""}${latest && version !== latest ? button("read", "Open v" + latest.rev, null, "soft", current + ":" + latest.rev) : ""}` : `<div class="tabs">${["edit", "split", "preview"].map((v) => button("mode", v[0].toUpperCase() + v.slice(1), null, v === mode ? "on" : "", v)).join("")}</div><small class="push" id="saveState">${connected ? "Draft saved" : "Unsynced"}</small>${button("snapshot", "Snapshot", "Plus", "soft")}`}</div>
 ${!reading && latest ? `<div class="hint line">Readers see v${latest.rev}. Your edits are private. ${button("read", "View discussion", null, "push", current + ":" + latest.rev)}</div>` : ""}
 <div class="surface">${!reading && mode !== "preview" ? '<div class="source"></div>' : ""}${reading || mode !== "edit" ? '<div class="reading"><article>' + md.render(reading ? d.history[version.rev - 1].text : d.text) + "</article></div>" : ""}</div>
 </div>${reading && side ? thread() : ""}</div>`;
}
const readme = `<div class="readme"><div class="bar">${icon("BookOpen")} README.md <small class="push">Proposed release copy</small></div><img width="1280" height="322" src="hero.jpg" alt="The running anvil approaching a desert city"><article><h1>Runvil Nexus</h1><p class="lede">Share the plan before you write the code.</p><p>Michael remembers an older client that still reads a field you’re about to remove. He highlights a line in your plan and tells you what breaks. You update the plan. Now the next person who asks why the field exists can read the exchange.</p><p>Runvil Nexus gives your team a shared place to review Markdown. Work privately, publish a revision and discuss the exact words your teammates saw. Run it on your own server with Docker and PostgreSQL.</p><h2>Try it locally</h2><p>Start Docker Desktop in Linux container mode. From the checkout, run this in PowerShell.</p><pre>.\\Start-Nexus.ps1</pre><p>Or use Docker Compose directly.</p><pre>docker compose up -d --build --wait
docker compose exec nexus nexus admin-link</pre><p>Open the private link and choose <b>Create administrator</b>. Use sample data in local test mode.</p><p class="accent">Installation and recovery guide &nbsp; · &nbsp; Read the field guide</p></article></div>`;
let savedSelection = "",
  saveTimer;
function render() {
  editor?.destroy();
  editor = null;
  clearTimeout(saveTimer);
  const dm = page === "inbox";
  if (dm)
    for (const m of dms) if (m.to === me && m.from === partner) m.read = true;
  shell.innerHTML = `<div class="strip"><b class="kicker">Prototype 01</b><select aria-label="View as" id="as">${names.map((n, i) => `<option value="${i}" ${me === i ? "selected" : ""}>As ${n}</option>`).join("")}</select>
 ${button("tour", "Live review", "Users") + button("incoming", "Incoming DM", "MessageSquare") + button("net", connected ? "Disconnect" : "Reconnect", connected ? "CloudOff" : "Wifi") + button("readme", "README", "BookOpen", page === "readme" ? "on push" : "push") + mini("reset", "RotateCcw", "Reset sample session")}</div>
 <header><button class="logo" data-act="home"><img alt="" src="favicon.png">Runvil<span>Nexus</span></button>
 <nav>${button("home", "Home", "House", page === "home" ? "here" : "") + button("dm", "Inbox " + badge(unread()), "Inbox", dm ? "here" : "", partner) + button("people", "People", "Users", page === "people" ? "here" : "")}</nav>
 <span class="push status ${connected ? "" : "lost"}">${connected ? "Connected" : "Offline"}</span><b class="who">${names[me]}</b>${av(me)}</header>
 ${!connected ? '<div class="hint">Reconnecting… Changes are held in this tab. Sharing and sending are paused.</div>' : ""}
 <main>${page === "readme" ? readme : page === "home" ? home() : page === "work" ? work() : dm ? `<div class="inbox">${roster(true)}${thread(true)}</div>` : `<section class="desk"><h1>People</h1><p class="muted">Select a person to message privately.</p><section class="box">${roster()}</section></section>`}</main>`;
  if ($(".source")) {
    const d = docs[current];
    editor = new EditorView({
      parent: $(".source"),
      doc: d.text,
      extensions: [
        lineNumbers(),
        history(),
        markdown(),
        EditorView.lineWrapping,
        keymap.of([...defaultKeymap, ...historyKeymap]),
        highlightActiveLine(),
        syntaxHighlighting(defaultHighlightStyle),
        EditorView.theme(
          {
            "&": { color: "#e0e4e9" },
            ".cm-gutters": {
              backgroundColor: "#111317",
              color: "#818690",
              border: "0",
            },
            ".cm-line": { padding: "0 12px" },
            ".cm-content": { caretColor: "#f2bd73", paddingTop: "22px" },
            "&.cm-focused": { outline: "none" },
          },
          { dark: true },
        ),
        EditorView.updateListener.of((v) => {
          if (!v.docChanged) return;
          d.text = v.state.doc.toString();
          d.age = "Just now";
          if ($(".reading article"))
            $(".reading article").innerHTML = md.render(d.text);
          if (connected) {
            $("#saveState").textContent = "Saving…";
            clearTimeout(saveTimer);
            saveTimer = setTimeout(
              () => ($("#saveState").textContent = "Draft saved"),
              950,
            );
          }
        }),
      ],
    });
  }
  if ($(".messages")) {
    $(".messages").scrollTop = $(".messages").scrollHeight;
    $("#send textarea").value = drafts[key()] || "";
  }
}
const key = () =>
  me + ":" + (page === "inbox" ? "dm" + partner : current + ":" + version?.rev);
function dialog(title, body, action, label) {
  modal.innerHTML = `<div class="line between"><h2 id="heading">${title}</h2>${mini("cancel", "X", "Close")}</div>${body}${action ? "<footer>" + button("cancel", "Cancel") + button(action, label, null, "gold") + "</footer>" : ""}`;
  modal.showModal();
}
function snapshot(note) {
  const d = docs[current];
  if (d.text === d.history.at(-1).text) return false;
  d.history.push({ text: d.text, note });
  return true;
}
function openDoc(i, rev) {
  current = i;
  page = "work";
  quote = savedSelection = "";
  mode = "preview";
  version = docs[i].pubs.find((p) => p.rev === rev) || null;
  side = !!version && innerWidth > 800;
  if (version) seen.add(i + ":" + rev + ":" + me);
  render();
}
function add(name, text) {
  if (!name.trim()) return;
  if (docs.some((d) => d.name === name && d.owner === me))
    name = name.replace(/\.md$/i, "") + "-" + docs.length + ".md";
  docs.push(doc(me, name, text, "Just now"));
  openDoc(docs.length - 1);
  toast("Private draft · Stored only in this mockup");
}
async function loadFile(files) {
  if (
    files.length !== 1 ||
    !/\.(md|markdown)$/i.test(files[0].name) ||
    files[0].size > 1048576
  )
    return toast("Choose one Markdown file up to 1 MiB.");
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(
      await files[0].arrayBuffer(),
    );
    if (text.includes("\0")) throw Error();
    add(files[0].name, text);
  } catch {
    toast("Choose a UTF-8 text file.");
  }
}
$("#file").onchange = (e) => {
  loadFile([...e.target.files]);
  e.target.value = "";
};
document.ondragover = (e) => {
  e.preventDefault();
  $(".hero")?.classList.add("drag");
};
document.ondragleave = () => $(".hero")?.classList.remove("drag");
document.ondrop = (e) => {
  e.preventDefault();
  $(".hero")?.classList.remove("drag");
  if (page === "home") loadFile([...e.dataTransfer.files]);
  else toast("Go to Home to drop a document.");
};
document.onselectionchange = () => {
  const s = getSelection();
  if ($(".reading")?.contains(s.anchorNode) && s.toString().trim())
    savedSelection = s.toString().slice(0, 250);
};
document.oninput = (e) => {
  if (e.target.matches("#send textarea")) drafts[key()] = e.target.value;
};
document.onchange = (e) => {
  if (e.target.id === "as") {
    me = +e.target.value;
    live.add(me);
    partner = me === 1 ? 0 : 1;
    page = "home";
    quote = "";
    $("#toast").hidden = true;
    render();
    const m = dms.findLast((m) => m.to === me && !m.read);
    if (m) toast("New message from " + names[m.from], m.from);
  }
};
document.onsubmit = (e) => {
  e.preventDefault();
  const text = $("#send textarea").value.trim();
  if (!text || !connected) return;
  const message = { from: me, text, time: "Just now" };
  if (page === "inbox") {
    dms.push({ ...message, to: partner, read: false });
    toast(
      live.has(partner)
        ? "Sent"
        : "Sent · Waiting in " + names[partner] + "’s Inbox",
    );
  } else version.messages.push({ ...message, quote });
  drafts[key()] = "";
  quote = savedSelection = "";
  render();
  $("#send textarea").focus();
};
let waiting = false;
document.onclick = (e) => {
  const b = e.target.closest("[data-act]");
  if (!b) return;
  const a = b.dataset.act,
    id = b.dataset.id,
    d = docs[current];
  $("#toast").hidden = true;
  if (a === "cancel") return modal.close();
  if (a === "reset") return location.reload();
  if (a === "pick") return $("#file").click();
  if (a === "sample") return add("api-transition.md", plan);
  if (a === "new")
    return dialog(
      "New Markdown file",
      '<label>Filename<input type="text" id="filename" value="untitled.md"></label>',
      "create",
      "Create",
    );
  if (a === "create") {
    const n = $("#filename").value.trim();
    if (!n) return;
    modal.close();
    add(n.endsWith(".md") ? n : n + ".md", "# New document\n\n");
    mode = "edit";
    render();
    return editor.focus();
  }
  if (a === "tour") {
    me = 0;
    live.add(1);
    const pub =
      docs[1].pubs[0] ||
      publish(1, [1, 2], "Can we safely drop the old field?");
    if (!pub.messages.length)
      pub.messages.push(
        {
          from: 1,
          time: "9:38 AM",
          text: "The 2.4 desktop client still reads this field. Could we keep it for one more release?",
          quote: "Remove the old customer ID in the next release.",
        },
        {
          from: 0,
          time: "9:40 AM",
          text: "Good catch. I’ll add a compatibility window to the plan.",
        },
      );
    seen.add("1:" + pub.rev + ":1");
    openDoc(1, pub.rev);
    side = true;
    return render();
  }
  if (a === "doc") return openDoc(+id);
  if (a === "read") {
    const [i, r] = id.split(":").map(Number);
    modal.close();
    return openDoc(i, r);
  }
  if (a === "dm") {
    partner = +id;
    page = "inbox";
  }
  if (["home", "readme", "people"].includes(a)) page = a;
  if (a === "mode") mode = id;
  if (["share", "snapshot", "publish", "save"].includes(a) && !connected)
    return toast("Reconnect first. Your text is safe in this tab.");
  if (a === "snapshot") {
    if (d.text === d.history.at(-1).text)
      return toast(
        "Already saved as v" +
          d.history.length +
          ". Edit first to create a new snapshot.",
      );
    return dialog(
      "Save snapshot",
      '<p>Keep a private checkpoint. Readers won’t see your changes.</p><label>Note<input type="text" id="note" placeholder="What changed?"></label>',
      "save",
      "Save snapshot",
    );
  }
  if (a === "save") {
    snapshot($("#note").value || "Checkpoint");
    modal.close();
    toast("Saved private snapshot v" + d.history.length);
  }
  if (a === "history")
    return dialog(
      "Version history",
      `<p>${esc(d.name)} · Select a snapshot to inspect it.</p>${d.history
        .map((h, i) =>
          button(
            "inspect",
            "v" +
              (i + 1) +
              " · " +
              esc(h.note) +
              (d.pubs.some((p) => p.rev === i + 1)
                ? " · Shared"
                : " · Private"),
            "Clock3",
            "row",
            i,
          ),
        )
        .reverse()
        .join("")}`,
    );
  if (a === "inspect") {
    modal.close();
    const h = d.history[+id];
    return dialog(
      "Snapshot v" + (+id + 1),
      `<pre style="white-space:pre-wrap;max-height:40vh;overflow:auto">${esc(h.text)}</pre>${button("history", "Back to history", "ArrowLeft")}${d.pubs.some((p) => p.rev === +id + 1) ? button("read", "Discussion", "MessagesSquare", "", current + ":" + (+id + 1)) : ""}<input type="hidden" id="rev" value="${id}">`,
      "restore",
      "Restore as draft",
    );
  }
  if (a === "restore") {
    snapshot("Before restore");
    d.text = d.history[+$("#rev").value].text;
    modal.close();
    return openDoc(current);
  }
  if (a === "share") {
    const rev = d.history.length + Number(d.text !== d.history.at(-1).text);
    const pub = d.pubs.find((p) => p.rev === rev);
    if (pub)
      return dialog(
        "Revision already shared",
        `<p>v${rev} is available to ${pub.to.map((i) => names[i]).join(", ")}. Edit your draft to share a new revision.</p>${button("read", "View discussion", "MessagesSquare", "soft", current + ":" + rev)}`,
      );
    return dialog(
      "Share revision " + rev,
      `<p><b>${esc(d.name)}</b> · Read and discuss<br>Only the people you select will see this snapshot. Later edits stay private.</p>${names.map((n, i) => (i === me ? "" : `<label><input type="checkbox" value="${i}" ${d.pubs.at(-1)?.to.includes(i) ? "checked" : ""}>${av(i, true)} ${n}</label>`)).join("")}<label for="note">Message (optional)</label><textarea id="note" placeholder="What would you like them to check?"></textarea><small id="validation"></small>`,
      "publish",
      "Share v" + rev,
    );
  }
  if (a === "publish") {
    const to = [...modal.querySelectorAll("input:checked")].map(
      (box) => +box.value,
    );
    if (!to.length) {
      $("#validation").textContent = "Select at least one teammate.";
      return;
    }
    const note = $("#note").value.trim() || "Ready for review.";
    snapshot(note);
    const pub = publish(current, to, note);
    modal.close();
    openDoc(current, pub.rev);
    return toast("Shared · Switch to " + names[to[0]] + " to see their Home.");
  }
  if (a === "close" || a === "discuss") side = !side;
  if (a === "quote") {
    if (!savedSelection) return toast("Select a passage in the preview first.");
    quote = savedSelection;
  }
  if (a === "unquote") quote = "";
  if (a === "net") {
    connected = !connected;
    if (connected) {
      toast(
        waiting
          ? "Reconnected · One missed message"
          : "Reconnected · Up to date",
      );
      waiting = false;
    }
  }
  if (a === "incoming") {
    const from = me === 1 ? 0 : 1;
    if (!connected) {
      waiting = true;
      dms.push({
        from,
        to: me,
        text: "Can we review the migration together?",
        time: "Just now",
        read: false,
      });
      return toast("A message is waiting. Reconnect to receive it.");
    }
    dms.push({
      from,
      to: me,
      text: "I checked the archive. Can we keep the legacy ID for one release?",
      time: "Just now",
      read: false,
    });
    if (page !== "inbox" || partner !== from)
      toast("New message from " + names[from], from);
  }
  render();
};
render();
