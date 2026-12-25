// Run against the built client with jsdom 26. No requests leave the test.
const { JSDOM } = require("jsdom"),
  assert = require("node:assert/strict"),
  fs = require("node:fs");
const html = fs.readFileSync("web/src/index.html", "utf8");
const js = fs.readFileSync("web/dist/app.js", "utf8");
const created = new Date().toISOString();
const owner = {
  id: 1,
  name: "Owner",
  admin: true,
  operator: false,
  status: "active",
  providers: ["operator"],
  joined: created,
};
const applicant = {
  id: 2,
  name: "<Applicant>",
  status: "pending",
  operator: false,
  providers: ["github"],
  revision: 42,
  joined: created,
  email: "person@example.org",
  verified: true,
};
const items = [];
const state = {
  site: "Nexus",
  claimed: true,
  configured: true,
  registration: "review",
  available: ["github"],
  providers: ["github"],
  review: { pending: 1, revision: 42 },
  user: owner,
};
const wait = () => new Promise((resolve) => setTimeout(resolve, 20));
const calls = [];
async function test(path, user, exercise) {
  const { window: w } = new JSDOM(html, {
    url: "https://nexus.example.test" + path,
    runScripts: "outside-only",
  });
  const q = (s) => w.document.querySelector(s);
  w.matchMedia = () => ({ matches: false });
  w.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  w.HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.onclose?.();
  };
  w.fetch = async (path, opt) => {
    const data = opt?.body ? JSON.parse(opt.body) : undefined;
    if (data !== undefined) calls.push([path, data]);
    if (path === "/api/v1/me") return Response.json({ ...state, user });
    if (path === "/api/v1/people") return Response.json([owner, applicant]);
    if (path === "/api/v1/admin")
      return Response.json({
        registered: ["github"],
        domains: [],
        origin: w.location.origin,
        events: [],
      });
    if (path === "/api/v1/invitations") {
      if (!data) return Response.json({ items, smtp: false });
      items.push({
        email: data.email,
        sender: owner.name,
        status: "manual",
        id: 1,
        created,
        expires: created,
      });
      return Response.json({
        url: w.location.origin + "/join#invite=test",
        body: "message",
      });
    }
    if (path.endsWith("/users/2") && data.action === "approve")
      applicant.status = "active";
    return Response.json(null);
  };
  const confirm = async () => {
    const dialog = q("#confirm[open]");
    assert(dialog);
    dialog.returnValue = "yes";
    dialog.close();
    await wait();
  };
  try {
    w.eval(js);
    await wait();
    await exercise(q, confirm, w);
  } finally {
    w.close();
  }
}
(async () => {
  await test("/people", owner, async (q, confirm) => {
    assert(q("[data-action=reject] svg"));
    assert(q("#list").textContent.includes("<Applicant>"));
    q("[data-action=approve]").click();
    await confirm();
    assert.deepEqual(calls.at(-1), [
      "/api/v1/admin/users/2",
      { action: "approve", revision: 42 },
    ]);
    assert(q("[data-action=disable]"));
    q("[data-role]").click();
    await confirm();
    assert.equal(calls.at(-1)[1].action, "grant");
    q("[data-nav=invitations]").click();
    await wait();
    q("#invite input").value = "guest@example.org";
    q("#invite button").click();
    await wait();
    assert(
      q("dialog[open] .draft").href.startsWith("mailto:guest@example.org?"),
    );
    assert.equal(
      q("dialog[open] input").value,
      "https://nexus.example.test/join#invite=test",
    );
    q("dialog[open]").close();
    assert(q("#invite-rows").textContent.includes("guest@example.org"));
    q("[data-invite=dismiss]").click();
    await confirm();
    assert.equal(calls.at(-1)[1].action, "dismiss");
    q("[data-nav=admin]").click();
    await wait();
    assert(q("[data-invite=clear]"));
    assert(q("[data-setup=github]"));
    q("#registration [value=closed]").click();
    q("#registration button").click();
    await confirm();
    assert.equal(calls.at(-1)[1].value, "closed");
  });
  await test("/invitations", { ...applicant, operator: true }, async (q) => {
    assert(q("#invite"));
    assert(
      !q("[data-invite=dismiss]") && !q("#mail") && !q("[data-nav=admin]"),
    );
  });
  await test("/", { ...applicant, status: "pending" }, async (q) => {
    assert(q("#profile"));
    assert(!q("nav"));
  });
  await test("/join#invite=abc", null, async (q, _, w) => {
    assert.equal(w.location.hash, "");
    assert.match(q("h1").textContent, /Accept/);
    q("[data-connection=github]").click();
    await wait();
    assert.deepEqual(calls.at(-1), [
      "/auth/login/github",
      { link: false, invite: "abc" },
    ]);
  });
  console.log(
    "Interface checks passed for owner, operator, applicant and invitation recipient.",
  );
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
