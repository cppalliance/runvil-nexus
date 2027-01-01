import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const uiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const html = fs.readFileSync(path.join(uiDir, "src/index.html"), "utf8");
const js = fs.readFileSync(path.join(uiDir, "dist/app.js"), "utf8");

const created = new Date().toISOString();
const profile = {
  avatar: null,
  picture: null,
  email: null,
  verified: false,
  admin: false,
  admission: "Automatic approval",
  decided: null,
  revision: 1,
};
const owner = {
  ...profile,
  id: 1,
  name: "Owner",
  admin: true,
  operator: false,
  status: "active",
  providers: ["operator"],
  joined: created,
};
const applicant = {
  ...profile,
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
  demo: false,
  local: false,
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
let savedSender;

async function runScenario(routePath, user, exercise) {
  const { window: w } = new JSDOM(html, {
    url: "https://nexus.example.test" + routePath,
    runScripts: "outside-only",
  });
  const q = (s) => w.document.querySelector(s);
  w.WebSocket = class {
    static OPEN = 1;
    readyState = 1;
    send() {}
    close() {}
  };
  w.matchMedia = () => ({ matches: false });
  w.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  w.HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.onclose?.();
  };
  w.fetch = async (url, opt) => {
    const data = opt?.body ? JSON.parse(opt.body) : undefined;
    if (data !== undefined) calls.push([url, data]);
    if (url === "/api/v1/home") {
      return Response.json({ people: [], files: [], shares: [], threads: [] });
    }
    if (url === "/api/v1/me") return Response.json({ ...state, user });
    if (url === "/api/v1/admin/mail") {
      if (data?.password === "invalid") {
        return Response.json(
          { error: "Authentication failed." },
          { status: 400 },
        );
      }
      savedSender = data;
      return Response.json(null);
    }
    if (url === "/api/v1/people") return Response.json([owner, applicant]);
    if (url === "/api/v1/admin") {
      return Response.json({
        broker: false,
        version: "test",
        registered: ["github"],
        domains: ["example.org", "*.example.org"],
        origin: w.location.origin,
        events: [],
      });
    }
    if (url === "/api/v1/admin/inference") {
      return Response.json({
        configured: false,
        enabled: false,
        base_url: "https://api.openai.com/v1",
        model: "gpt-4o-mini",
        daily_limit: 50,
      });
    }
    if (url === "/api/v1/studio/room") {
      return Response.json({
        slots: Array.from({ length: 8 }, (_, idx) => ({
          slot: idx + 1,
          member_id: idx === 0 ? 1 : null,
          name: idx === 0 ? "Owner" : null,
          avatar: null,
          connected: idx === 0,
          muted: false,
          cam_off: false,
          speaking: false,
          degraded: false,
          viewing_bundle: null,
        })),
        ice_servers: [],
      });
    }
    if (url === "/api/v1/studio/bundles") {
      if (!data) return Response.json([]);
      return Response.json({ id: 7, head_revision: 1 });
    }
    if (url === "/api/v1/studio/bundles/7") {
      return Response.json({
        id: 7,
        name: "Refactor: Presence Signaling",
        owner: 1,
        owner_name: "Owner",
        head_revision_id: 1,
        timeline: [
          {
            node_id: "r1",
            db_id: 1,
            kind: "commit",
            status: "head",
            branch: 0,
            parent: null,
            base_revision_id: null,
            title: "Initial published bundle",
            description: "",
            author: 1,
            author_name: "Owner",
            created,
            primary_file: "refactor-plan.md",
            files: [{ path: "refactor-plan.md", body: "# Presence" }],
            diffs: {
              "refactor-plan.md": [{ t: "add", ln: 1, s: "# Presence" }],
            },
          },
        ],
        viewers: [{ id: 1, name: "Owner", avatar: null }],
        messages: [],
        inference_configured: false,
      });
    }
    if (url === "/api/v1/invitations") {
      if (!data) {
        return Response.json({
          items,
          smtp: Boolean(savedSender),
          from: savedSender?.from ?? null,
          host: savedSender?.host ?? null,
        });
      }
      items.push({
        email: data.email,
        sender: owner.name,
        status: "manual",
        id: 1,
        created,
        expires: created,
        finished: null,
        failure: null,
      });
      return Response.json({
        id: 1,
        status: "manual",
        url: w.location.origin + "/join#invite=test",
        body: "message",
      });
    }
    if (url.endsWith("/users/2") && data.action === "approve") {
      applicant.status = "active";
    }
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

describe("SPA interface", () => {
  it("rejects malformed server responses at the runtime boundary", async () => {
    await runScenario("/people", { ...owner, admin: "false" }, async (q) => {
      assert(q("#refresh"));
      assert.match(q("#notice").textContent, /Unexpected server response/);
    });
  });

  it("drives owner directory, invitations, mail setup, and admin policies", async () => {
    await runScenario("/people", owner, async (q, confirm) => {
      assert.equal(q("nav a[data-nav=invitations]").pathname, "/invitations");
      assert(q("[data-action=reject] svg"));
      assert(q("#list").textContent.includes("<Applicant>"));
      q("[data-action=reject]").click();
      assert(q('[value="reject"]').checked);
      await confirm();
      assert.deepEqual(calls.at(-1)[1], { action: "reject", revision: 42 });
      q("[data-action=reject]").click();
      q('[value="reject_delete"]').click();
      assert.equal(
        q('#confirm [value="yes"]').textContent,
        "Decline and delete",
      );
      await confirm();
      assert.deepEqual(calls.at(-1)[1], {
        action: "reject_delete",
        revision: 42,
      });
      q("[data-transfer=github]").click();
      assert.match(q("#confirm").textContent, /full administrator access/);
      await confirm();
      assert.deepEqual(calls.at(-1), [
        "/auth/login/github",
        {
          link: true,
          invite: null,
          transfer: { id: 2, revision: 42 },
        },
      ]);
      q("[data-action=approve]").click();
      await confirm();
      assert.deepEqual(calls.at(-1), [
        "/api/v1/admin/users/2",
        { action: "approve", revision: 42 },
      ]);
      assert(q("[data-action=disable]"));
      assert(!q("[data-transfer]"));
      q("[data-role]").click();
      await confirm();
      assert.equal(calls.at(-1)[1].action, "grant");
      q("[data-nav=invitations]").click();
      await wait();
      assert(q("main:focus"));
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
      q("[data-mail=gmail]").click();
      q("#mail [name=from]").value = "sender@example.org";
      q("#mail [name=password]").value = "abcd efgh ijkl mnop";
      q("#mail [type=submit]").click();
      await wait();
      assert.deepEqual(savedSender, {
        from: "sender@example.org",
        username: "sender@example.org",
        host: "smtp.gmail.com",
        port: 465,
        password: "abcdefghijklmnop",
      });
      assert(q("#test-mail"));
      q("[data-mail=ses]").click();
      const csv = q("#smtp-csv");
      let content = "Access key ID,Secret access key\nexample,wrong";
      Object.defineProperty(csv, "files", {
        value: [{ size: 90, text: async () => content }],
      });
      await csv.onchange();
      assert.equal(q("#mail [name=password]").value, "");
      content =
        '\uFEFF"User name","SMTP user name","SMTP password"\r\n"fixture","AAAAAAAAAAAAAAAAAAAA","invalid"\r\n';
      await csv.onchange();
      assert.equal(q("#mail [name=username]").value, "AAAAAAAAAAAAAAAAAAAA");
      assert(q("#aws-steps a").href.includes("us-east-2"));
      q("#mail [type=submit]").click();
      await wait();
      assert.match(q("#mail [role=status]").textContent, /Authentication failed/);
      assert.equal(savedSender.host, "smtp.gmail.com");
      q("#mail [name=password]").value = "fixture";
      q("#mail [type=submit]").click();
      await wait();
      assert.equal(savedSender.host, "email-smtp.us-east-2.amazonaws.com");
      q("#test-mail").click();
      await wait();
      assert.equal(calls.at(-1)[0], "/api/v1/admin/mail/test");
      q("#disconnect-mail").click();
      await confirm();
      assert.equal(savedSender, null);
      assert(q('[data-remove="*.example.org"]'));
      assert.match(q("#domain-help").textContent, /subdomains/);
      q("#domain input").value = "*.CppAlliance.org";
      q("#domain button").click();
      assert.match(q("#confirm").textContent, /parent domain/);
      await confirm();
      assert.deepEqual(calls.at(-1), [
        "/api/v1/admin",
        { kind: "domain", value: "*.cppalliance.org", enabled: true },
      ]);
      q('[data-remove="*.example.org"]').click();
      await confirm();
      assert.equal(calls.at(-1)[1].enabled, false);
      q("#registration [value=closed]").click();
      q("#registration button").click();
      await confirm();
      assert.equal(calls.at(-1)[1].value, "closed");
    });
  });

  it("scopes operator, pending applicant, and invitation-link views", async () => {
    await runScenario(
      "/invitations",
      { ...applicant, operator: true },
      async (q) => {
        assert(q("#invite"));
        assert(
          !q("[data-invite=dismiss]") &&
            !q("[data-mail]") &&
            !q("[data-nav=admin]"),
        );
      },
    );

    await runScenario("/", { ...applicant, status: "pending" }, async (q) => {
      assert(q("#profile"));
      assert.equal(q("h1").textContent, "Your request is in");
      assert(!q("h1 ~ h1, .page-title h1"));
      assert(!q("nav"));
    });

    await runScenario("/join#invite=abc", null, async (q, _, w) => {
      assert.equal(w.location.hash, "");
      assert.match(q("h1").textContent, /Accept/);
      q("[data-connection=github]").click();
      await wait();
      assert.deepEqual(calls.at(-1), [
        "/auth/login/github",
        { link: false, invite: "abc" },
      ]);
    });
  });

  it("renders the 8-slot Studio strip and publishes a sample bundle on Home", async () => {
    await runScenario("/", owner, async (q) => {
      assert.equal(q(".st-strip").querySelectorAll(".st-tile").length, 8);
      assert(q(".st-ctrl-tile"));
      assert(q("#st-drop-card"));
      q("#st-sample-bundle").click();
      assert.equal(q("#st-bundle-name").value, "Refactor: Presence Signaling");
      q("#st-publish-btn").click();
      await wait();
      assert.equal(calls.at(-1)[0], "/api/v1/studio/bundles");
      assert.match(q(".st-bundle-title").textContent, /Refactor: Presence Signaling/);
      assert(q(".st-log-drawer"));
      assert(q(".st-viewer-av"));
    });
  });
});
