// Run from the repository root with Node 22+ and Docker Compose.
import { studioChecks } from "./studio.mjs";
import { workspaceChecks } from "./workspace.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setDefaultResultOrder } from "node:dns";
import { setTimeout as wait } from "node:timers/promises";
import { createServer } from "node:net";

setDefaultResultOrder("ipv4first");
const listener = createServer();
await new Promise((resolve) => listener.listen(0, "127.0.0.1", resolve));
const port = String(listener.address().port);
await new Promise((resolve) => listener.close(resolve));
const origin = "http://localhost:" + port;
const project = "nexus-check-" + randomUUID();
const env = {
  ...process.env,
  NEXUS_ORIGIN: origin,
  NEXUS_PORT: port,
  NEXUS_LOCAL_TEST: "true",
  OIDC_ISSUER: "",
  OIDC_CLIENT_SECRET: "",
  OIDC_CLIENT_ID: "",
  POSTGRES_PASSWORD: "isolated-test",
};

function compose(...args) {
  return execFileSync(
    "docker",
    ["compose", "-f", "compose.yaml", "-p", project, ...args],
    { env, encoding: "utf8", windowsHide: true },
  ).trim();
}
function grant() {
  const url = new URL(compose("exec", "-T", "nexus", "nexus", "admin-link"));
  assert.equal(url.origin, origin);
  return { token: new URLSearchParams(url.hash.slice(1)).get("operator") };
}
async function ready() {
  for (let i = 0; i < 60; ++i) {
    try {
      if ((await fetch(origin + "/health")).ok) return;
    } catch {}
    await wait(500);
  }
  throw Error("Nexus did not become ready");
}
async function request(path, cookie = "", data, status = 200, from = origin) {
  const r = await fetch(origin + path, {
    method: data === undefined ? "GET" : "POST",
    redirect: "manual",
    headers: {
      cookie,
      origin: from,
      "X-Nexus-Request": "1",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(data),
  });
  assert.equal(
    r.status,
    status,
    path + " returned " + r.status + " expected " + status,
  );
  if (status === 303) {
    const session = r.headers.getSetCookie()[0];
    assert.ok(session.includes("HttpOnly") && session.includes("SameSite=Lax"));
    return session.split(";")[0];
  }
  if (r.headers.get("Content-Type")?.includes("json")) return r.json();
}
const me = async (cookie) => (await request("/api/v1/me", cookie)).user;
const register = (email, verified = true, expected = 303) =>
  request("/auth/local", "", { name: "Tester", email, verified }, expected);
const admin = "/api/v1/admin",
  directory = "/api/v1/people";
try {
  compose("up", "-d", "--build", "--wait");
  await ready();
  const chapter = await fetch(origin + "/docs/workshop/");
  assert.equal(chapter.headers.get("cache-control"), "no-store");
  const article = await chapter.text();
  for (const [path, html] of [["/", await (await fetch(origin)).text()], ["/docs/workshop/", article]]) {
    assert.ok(html.includes(`property="og:url" content="${origin}${path}"`));
    assert.ok(html.includes(`property="og:image" content="${origin}/social-preview.jpg"`));
    assert.ok(html.includes('name="twitter:card" content="summary_large_image"'));
    assert.ok(!html.includes("@@ORIGIN@@"));
  }
  const webManifest = await (await fetch(origin + "/site.webmanifest")).json();
  for (const path of ["/favicon.ico", "/apple-touch-icon.png", "/social-preview.jpg", ...webManifest.icons.map(icon => icon.src)]) {
    const response = await fetch(origin + path, { method: "HEAD" });
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get("content-type"), /^image\//);
  }
  const assets = [...article.matchAll(/(?:href|src)="(\/docs\/static\/[^"]+)"/g)];
  assert.equal(assets.length, 4); // Two fonts, the stylesheet and the script.
  for (const [, path] of assets) {
    const res = await fetch(origin + path, { method: "HEAD" });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "public, max-age=31536000, immutable");
  }
  const account = await fetch(origin + "/api/v1/me");
  assert.equal(account.headers.get("cache-control"), "no-store");
  const first = await request("/api/v1/me");
  assert.ok(!first.claimed && first.demo && !first.configured);
  // The CLI goes through the same configuration and database guards as serve.
  for (const [setting, reason] of [
    ["NEXUS_LOCAL_TEST=false", "separate databases"],
    ["NEXUS_ORIGIN=https://example.test", "loopback origin"],
  ]) {
    assert.throws(
      () =>
        compose("exec", "-T", "-e", setting, "nexus", "nexus", "admin-link"),
      (error) => error.status === 1 && error.stderr.includes(reason),
    );
  }
  await request("/people");
  await request("/join");
  await request("/api/v1/unknown", "", undefined, 404);
  await register("premature@example.test", true, 403);
  const stale = grant(),
    token = grant();
  await request("/auth/operator", "", stale, 403);
  await request("/auth/operator", "", token, 403, "https://example.test");
  const race = await Promise.all(
    [0, 1].map(() =>
      fetch(origin + "/auth/operator", {
        method: "POST",
        redirect: "manual",
        headers: {
          origin,
          "X-Nexus-Request": "1",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(token),
      }),
    ),
  );
  assert.deepEqual(race.map((r) => r.status).sort(), [303, 403]);
  assert.equal(
    race.find((r) => r.status === 303).headers.getSetCookie().length,
    2,
  );
  await request("/auth/operator", "", token, 403);
  const op = race
    .find((r) => r.status === 303)
    .headers.getSetCookie()[0]
    .split(";")[0];
  const owner = await me(op);
  assert.ok(owner.admin);
  const record = async (id) =>
    (await request(directory, op)).find((p) => p.id === id);
  const change = async (id, action, status = 200, expected) =>
    request(
      admin + "/users/" + id,
      op,
      { action, revision: expected ?? (await record(id)).revision },
      status,
    );
  await change(owner.id, "disable", 400);
  await change(owner.id, "reject_delete", 400);
  const disposable = await register("disposable@example.test");
  const pending = await me(disposable);
  const beforeDelete = await record(pending.id);
  await request(admin + "/users/" + pending.id, disposable,
    {action: "reject_delete", revision: beforeDelete.revision}, 403);
  await change(pending.id, "reject_delete", 400, beforeDelete.revision - 1);
  await change(pending.id, "reject_delete");
  assert.equal(await me(disposable), null);
  assert.equal(await record(pending.id), undefined);
  const deleted = (await request(admin, op)).events[0];
  assert.equal(deleted.action, "Declined (deleted, no tombstone)");
  assert.equal(deleted.actor, owner.name);
  assert.ok(deleted.detail.includes("(#" + pending.id + ")"));
  const fresh = await me(await register("disposable@example.test"));
  assert.notEqual(fresh.id, pending.id);
  assert.equal(fresh.status, "pending");
  await change(fresh.id, "reject_delete");
  const policy = (kind, value, enabled, status = 200) =>
    request(admin, op, { kind, value, enabled }, status);
  await policy("domain", "*.org", true, 400);
  await policy("domain", "CPPAlliance.org", true);
  assert.deepEqual((await request(admin, op)).domains, ["cppalliance.org"]);
  await policy("provider", "github", false);
  assert.ok(!(await request("/api/v1/me")).providers.includes("github"));
  const guest = await register("guest@example.test");
  const id = (await me(guest)).id;
  assert.equal((await me(guest)).status, "pending");
  await request(directory, guest, undefined, 403);
  await request(admin, guest, undefined, 403);
  const review = (await request("/api/v1/me", op)).review;
  assert.equal(review.pending, 1);
  assert.equal((await request("/api/v1/me", guest)).review, null);
  await request("/api/v1/me", "", { name: "Anonymous" }, 403);
  await request(
    admin + "/users/" + id,
    guest,
    { action: "approve", revision: review.revision },
    403,
  );
  // Plain black 192px JPEG, encoded once to keep this test dependency-free.
  const jpeg =
    "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCADAAMADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD8qqKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooA//Z";
  await request("/api/v1/me", guest, { name: "Applicant", avatar: jpeg });
  const photo = (await me(guest)).avatar;
  assert.ok(photo.startsWith("/api/v1/avatars/" + id + "?v="));
  assert.equal((await record(id)).name, "Applicant");
  await request(photo, "", undefined, 404);
  await request("/api/v1/avatars/" + owner.id, guest, undefined, 404);
  const checkPhoto = async (cookie) => {
    const response = await fetch(origin + photo, { headers: { cookie } });
    assert.equal(response.headers.get("content-type"), "image/jpeg");
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(
      "data:image/jpeg;base64," +
        Buffer.from(await response.arrayBuffer()).toString("base64"),
      jpeg,
    );
  };
  await checkPhoto(op);
  await checkPhoto(guest);
  await change(id, "approve", 400, review.revision);
  await change(id, "disable", 400);
  await change(id, "approve");
  await change(id, "reject", 400);
  await change(id, "reject_delete", 400);
  assert.equal((await request("/api/v1/me", op)).review.pending, 0);
  assert.equal((await me(guest)).status, "active");
  const configPath = admin + "/providers/";
  const fixture = {
    client_id: "Iv1.test",
    client_secret: "dummy-value-never-return",
  };
  await request(configPath + "github", guest, fixture, 403);
  await request(admin + "/github-manifest", guest, {}, 403);
  const { manifest, state } = await request(admin + "/github-manifest", op, {});
  assert.equal(manifest.url, origin);
  assert.equal("hook_attributes" in manifest, false);
  assert.equal(manifest.redirect_url, origin + "/admin/github-return");
  assert.deepEqual(manifest.callback_urls, [origin + "/auth/callback/github"]);
  assert.deepEqual(manifest.default_permissions, { emails: "read" });
  assert.ok(state.length > 32);
  const badState = await fetch(
    origin + "/admin/github-return?state=wrong&code=example",
    {
      headers: { cookie: op },
      redirect: "manual",
    },
  );
  assert.equal(badState.headers.get("location"), "/admin?error=manifest");
  await request(configPath + "apple", op, fixture, 400);
  await request(configPath + "google-oauth2", op, fixture, 400);
  await request(configPath + "google-oauth2", op, {
    ...fixture,
    client_id: "example.apps.googleusercontent.com",
  });
  await request(configPath + "github", op, fixture);
  await request(configPath + "github", op, fixture, 400);
  await request(configPath + "github", op, { ...fixture, replace: true });
  await request(configPath + "facebook", op, {
    ...fixture,
    client_id: "12345",
  });
  await request(configPath + "windowslive", op, {
    ...fixture,
    client_id: "test-microsoft",
  });
  const settings = await request(admin, op);
  assert.deepEqual(settings.registered, [
    "facebook",
    "github",
    "google-oauth2",
    "windowslive",
  ]);
  assert.ok(!JSON.stringify(settings).includes(fixture.client_secret));
  assert.deepEqual(
    (await request("/api/v1/me", op)).available,
    settings.registered,
  );
  assert.deepEqual((await request("/api/v1/me")).available, []);
  await request("/auth/login/github", guest, { link: true }, 403);
  const begin = async (key) =>
    new URL((await request("/auth/login/" + key, op, { link: true })).url);
  await request("/auth/login/github", op, {link:true, transfer:{id,revision:1}},403);
  const github = await begin("github");
  assert.equal(github.origin, "https://github.com");
  assert.equal(
    github.searchParams.get("redirect_uri"),
    manifest.callback_urls[0],
  );
  assert.equal(github.searchParams.get("code_challenge_method"), "S256");
  assert.ok(!github.href.includes(fixture.client_secret));
  await policy("provider", "github", false);
  await request("/auth/login/github", op, { link: true }, 403);
  await policy("provider", "github", true);
  await request(
    admin,
    guest,
    { kind: "domain", value: "example.test", enabled: true },
    403,
  );
  await request(
    "/api/v1/me",
    guest,
    { name: "Ada", avatar: "data:image/jpeg;base64,AAAA" },
    400,
  );
  await request(
    "/api/v1/me",
    guest,
    { name: "Ada", avatar: "data:image/jpeg;base64,/9j//9k=" },
    400,
  );
  await request("/api/v1/me", guest, { name: "Ada" });
  const member = await register("member@CPPAlliance.org");
  assert.equal((await me(member)).status, "active");
  await checkPhoto(member);
  await workspaceChecks(origin,[guest,id],[member,(await me(member)).id],[op,owner.id]);
  await studioChecks(origin,[guest,id],[member,(await me(member)).id],[op,owner.id]);
  await request(
    admin + "/users/" + id,
    member,
    { action: "disable", revision: (await record(id)).revision },
    403,
  );
  const unverified = await register("new@cppalliance.org", false);
  assert.equal((await me(unverified)).status, "pending");
  await request(photo, unverified, undefined, 404);
  await request("/api/v1/me", unverified, { name: "Pending", avatar: jpeg });
  await request((await me(unverified)).avatar, member, undefined, 404);
  const sub = await register("new@sub.cppalliance.org");
  assert.equal((await me(sub)).status, "pending");
  const subId = (await me(sub)).id;
  await change(subId, "reject");
  assert.equal((await record(subId)).admission, "Declined");
  assert.equal((await request(admin, op)).events[0].action, "Declined (tombstoned)");
  await register("new@sub.cppalliance.org", true, 403);
  await change(subId, "restore");
  await change(subId, "reject");
  assert.equal(await me(sub), null);
  const publicList = await request(directory, member);
  assert.ok(
    publicList.every(
      (p) => p.status === "active" && !("email" in p) && !("providers" in p),
    ),
  );
  assert.equal(publicList.length, 3);
  const other = await register("guest@example.test");
  assert.equal((await me(other)).name, "Ada");
  await change(id, "disable");
  assert.equal((await record(id)).admission, "Decommissioned");
  assert.ok((await record(id)).decided);
  await request(photo, member, undefined, 404);
  await checkPhoto(op);
  await request("/api/v1/me", guest, { name: "Disabled" }, 403);
  assert.ok(!(await request(directory, member)).some((p) => p.id === id));
  for (const cookie of [guest, other]) {
    assert.equal(await me(cookie), null);
    await request(directory, cookie, undefined, 403);
  }
  await register("guest@example.test", true, 403);
  await change(id, "restore");
  assert.equal(
    (await me(await register("guest@example.test"))).status,
    "pending",
  );
  const restored = await register("guest@example.test");
  await request("/api/v1/me", restored, { name: "Ada", avatar: "initials" });
  assert.equal((await me(restored)).avatar, null);
  assert.ok((await me(restored)).initials_only);
  await request(photo, op, undefined, 404);
  await request("/api/v1/me", restored, { name: "Ada", avatar: "" });
  assert.equal((await me(restored)).initials_only, false);
  await policy("domain", "cppalliance.org", false);
  assert.equal(
    (await me(await register("later@cppalliance.org"))).status,
    "pending",
  );
  compose("restart", "nexus");
  await ready();
  assert.equal(
    (await begin("facebook")).searchParams.get("client_id"),
    "12345",
  );
  assert.equal((await me(member)).status, "active");
  assert.ok(
    (await request(admin, op)).events.some(
      (e) => e.action === "Decommissioned",
    ),
  );
  assert.equal((await request(directory, op)).length, 6);
  for (const bad of [
    "*.co.uk",
    "*.github.io",
    "dev.*.example.org",
    "*cppalliance.org",
    "*. cppalliance.org",
  ]) {
    await policy("domain", bad, true, 400);
  }
  const wildcard = "*.cppalliance.org";
  await policy("domain", "  *.CPPAlliance.ORG ", true);
  await policy("domain", wildcard, true, 400);
  assert.deepEqual((await request(admin, op)).domains, [wildcard]);
  for (const [email, verified] of [
    ["root@cppalliance.org", true],
    ["lookalike@notcppalliance.org", true],
    ["other@dev.cppalliance.org.example.com", true],
    ["no@dev.cppalliance.org", false],
    ["bad@*.cppalliance.org", true],
  ])
    assert.equal((await me(await register(email, verified))).status, "pending");
  await register("new@sub.cppalliance.org", true, 403);
  const nested = await me(await register("dev@a.b.CPPAlliance.org"));
  assert.equal(nested.status, "active");
  assert.equal(
    (await record(nested.id)).admission,
    "Verified domain · *.cppalliance.org",
  );
  await policy("domain", "cppalliance.org", true);
  assert.equal((await request(admin, op)).domains.length, 2);
  assert.equal(
    (await me(await register("root@cppalliance.org"))).status,
    "pending",
  );
  assert.equal(
    (await me(await register("next@cppalliance.org"))).status,
    "active",
  );
  await policy("domain", "dev.cppalliance.org", true);
  const direct = await me(await register("both@dev.cppalliance.org"));
  assert.equal(
    (await record(direct.id)).admission,
    "Verified domain · dev.cppalliance.org",
  );
  await policy("domain", "dev.cppalliance.org", false);
  await policy("domain", wildcard, false);
  assert.equal(
    (await me(await register("later@a.b.cppalliance.org"))).status,
    "pending",
  );
  assert.equal((await record(nested.id)).status, "active");
  await policy("domain", wildcard, true);
  const invites = "/api/v1/invitations";
  const inventory = async (user = op) => (await request(invites, user)).items;
  const issue = async (email, user = op) => {
    const result = await request(invites, user, { email, manual: true });
    const url = new URL(result.url);
    assert.equal(url.origin, origin);
    assert.equal(url.pathname, "/join");
    assert.equal(url.search, "");
    const token = new URLSearchParams(url.hash.slice(1)).get("invite");
    assert.equal(token.length, 43);
    assert.ok(!JSON.stringify(await inventory()).includes(token));
    return token;
  };
  const use = (email, invite, verified = true, status = 303) =>
    request(
      "/auth/local",
      "",
      { email, invite, verified, name: "Invitee" },
      status,
    );
  const manage = (action, id, user = op, status = 200) =>
    request(invites + "/manage", user, { action, id }, status);
  const memberId = (await me(member)).id;
  await request("/invitations");
  await request(invites, member, undefined, 403);
  await request(
    invites,
    member,
    { email: "invite@test.org", manual: true },
    403,
  );
  await request(invites, op, { email: "invalid", manual: true }, 400);
  await request(invites, op, { email: "nobody@test.org", manual: false }, 400);
  await request(
    admin + "/mail",
    op,
    {
      host: "bad",
      port: 25,
      username: "",
      password: "",
      from: "sender@test.org",
    },
    400,
  );
  await change(memberId, "grant");
  assert.equal((await me(member)).operator, true);
  await request(admin, member, undefined, 403);
  await request(admin + "/mail", member, null, 403);
  await request(admin + "/mail/test", member, {}, 403);
  await request(admin + "/mail/test", op, {}, 400);
  await request(
    admin + "/users/" + id,
    member,
    { action: "grant", revision: 1 },
    403,
  );
  await policy("registration", "closed", true);
  await register("closed@a.cppalliance.org", true, 403);
  await register("stranger@test.org", true, 403);
  assert.equal(
    (await me(await register("member@cppalliance.org"))).id,
    memberId,
  );
  const invited = await issue("Invited@example.test", member);
  const start = await fetch(origin + "/auth/login/github", {
    method: "POST",
    headers: {
      origin,
      "X-Nexus-Request": "1",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ link: false, invite: invited }),
  });
  assert.equal(start.status, 200);
  const destination = new URL((await start.json()).url);
  assert.ok(!destination.href.includes(invited));
  const cancel = await fetch(
    origin +
      "/auth/callback/github?error=access_denied&state=" +
      destination.searchParams.get("state"),
    {
      redirect: "manual",
      headers: { cookie: start.headers.getSetCookie()[0].split(";")[0] },
    },
  );
  assert.equal(cancel.headers.get("location"), "/?error=login");
  assert.match((await inventory())[0].failure, /canceled/);
  const [firstInvite] = await inventory();
  assert.equal(
    Date.parse(firstInvite.expires) - Date.parse(firstInvite.created),
    86400000,
  );
  await use("different@example.test", invited, true, 403);
  await use("invited@example.test", invited, false, 403);
  assert.match((await inventory())[0].failure, /verify/);
  const accepted = await use("INVITED@example.test", invited);
  assert.equal((await me(accepted)).status, "active");
  assert.equal((await inventory())[0].status, "accepted");
  await use("invited@example.test", invited, true, 403);
  const pendingInvite = await issue("guest@example.test");
  assert.equal((await inventory(member)).length, 1);
  await manage("revoke", (await inventory())[0].id, member, 400);
  assert.equal(
    (await me(await use("guest@example.test", pendingInvite))).id,
    id,
  );
  assert.equal((await me(restored)).status, "active");
  const expired = await issue("expired@test.org");
  compose(
    "exec",
    "-T",
    "db",
    "psql",
    "-U",
    "nexus",
    "-c",
    "UPDATE invitations SET expires=now()-interval '1 minute' WHERE email='expired@test.org'",
  );
  assert.equal((await inventory())[0].status, "expired");
  await use("expired@test.org", expired, true, 403);
  await request(
    "/auth/login/github",
    "",
    { link: false, invite: expired },
    403,
  );
  const revoked = await issue("revoked@test.org", member);
  await change(memberId, "revoke");
  assert.equal((await inventory())[0].status, "revoked");
  await use("revoked@test.org", revoked, true, 403);
  await request(invites, member, undefined, 403);
  await policy("registration", "automatic", true);
  const automatic = await register("automatic@test.org");
  assert.equal((await me(automatic)).status, "active");
  await change((await me(automatic)).id, "disable");
  await register("automatic@test.org", true, 403);
  await request(
    invites,
    op,
    { email: "automatic@test.org", manual: true },
    400,
  );
  await policy("registration", "review", true);
  await policy("registration", "unknown", true, 400);
  // A restored applicant can have both sent and accepted invitations.
  const former = await use("former@test.org", await issue("former@test.org"));
  const formerId = (await me(former)).id;
  await change(formerId, "grant");
  await issue("former-guest@test.org", former);
  await change(formerId, "disable");
  await change(formerId, "restore");
  await change(formerId, "reject_delete");
  assert.equal(await record(formerId), undefined);
  assert.equal((await inventory())[0].sender, "Deleted account");
  assert.equal((await inventory())[0].status, "revoked");
  assert.equal((await inventory())[1].status, "accepted");
  await manage("dismiss", firstInvite.id);
  const replaced = await issue("duplicate@test.org");
  const replacement = await issue("duplicate@test.org");
  await use("duplicate@test.org", replaced, true, 403);
  const latest = (await inventory())[0];
  await manage("revoke", latest.id);
  await use("duplicate@test.org", replacement, true, 403);
  const cleared = await issue("clear@test.org");
  await manage("clear");
  assert.equal((await inventory()).length, 0);
  await use("clear@test.org", cleared, true, 403);
  console.log(
    "Passed registration modes, invitation ownership, matching, expiry, rejection, replay, revocation, dismissal and operator checks.",
  );
  await request("/auth/logout", op, {});
  assert.equal(await me(op), null);
  const again = await request("/auth/operator", "", grant(), 303);
  assert.equal((await me(again)).id, owner.id);
  console.log(
    "Passed setup race, provider registration, access controls, policies, session revocation, restart and operator recovery.",
  );
} finally {
  // Only this process's random Compose project is disposable.
  compose("down", "--volumes", "--rmi", "local");
}
