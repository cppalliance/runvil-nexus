// Run from the repository root with Node 22+ and Docker Compose.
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
  const change = (id, action, status = 200) =>
    request(admin + "/users/" + id, op, { action }, status);
  await change(owner.id, "disable", 400);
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
  await change(id, "approve");
  assert.equal((await me(guest)).status, "active");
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
  const unverified = await register("new@cppalliance.org", false);
  assert.equal((await me(unverified)).status, "pending");
  const sub = await register("new@sub.cppalliance.org");
  assert.equal((await me(sub)).status, "pending");
  await change((await me(sub)).id, "reject");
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
  await policy("domain", "cppalliance.org", false);
  assert.equal(
    (await me(await register("later@cppalliance.org"))).status,
    "pending",
  );
  compose("restart", "nexus");
  await ready();
  assert.equal((await me(member)).status, "active");
  assert.ok(
    (await request(admin, op)).events.some(
      (e) => e.action === "Decommissioned",
    ),
  );
  assert.equal((await request(directory, op)).length, 6);
  await request("/auth/logout", op, {});
  assert.equal(await me(op), null);
  const again = await request("/auth/operator", "", grant(), 303);
  assert.equal((await me(again)).id, owner.id);
  console.log(
    "Passed setup race, registration, access controls, policies, session revocation, restart and operator recovery.",
  );
} finally {
  // Only this process's random Compose project is disposable.
  compose("down", "--volumes", "--rmi", "local");
}
