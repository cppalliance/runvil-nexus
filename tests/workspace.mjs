import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function workspaceChecks(origin, author, reader, admin) {
  function client([cookie, member]) {
    return async (path, data, status = 200) => {
      const r = await fetch(origin + "/api/v1/" + path, {
        method: data ? "POST" : "GET",
        headers: {
          cookie,
          origin,
          "X-Nexus-Request": "1",
          "X-Nexus-Member": String(member),
          "Content-Type": "application/json",
        },
        body: JSON.stringify(data),
      });
      assert.equal(r.status, status, path + " returned " + r.status);
      return r.headers.get("content-type")?.includes("json")
        ? r.json()
        : undefined;
    };
  }
  const write = client(author),
    read = client(reader),
    outside = client(admin);
  await write(
    "thread",
    { action: "mute", key: reader[1], muted: true, extra: "x".repeat(100001) },
    413,
  );
  await client([reader[0], author[1]])("home", undefined, 403);
  const name = randomUUID() + ".md",
    body = "# Hello" + "a".repeat(102400);
  const { id, generation } = await write("documents", { name, body });
  await write("documents", { name, body }, 400);
  await read("documents/" + id, undefined, 404);
  await outside("documents/" + id, undefined, 404);
  const pub = {
    action: "snapshot",
    id,
    generation,
    note: "Share",
    readers: [reader[1]],
  };
  const { edition } = await write("publish", pub);
  assert.equal((await write("publish", pub)).edition, edition);
  assert.equal((await read("editions/" + edition)).body, body);
  assert.ok((await read("home")).shares.some((s) => s.id === edition));
  await outside("editions/" + edition, undefined, 404);
  const newer = await write("documents", {
    id,
    generation,
    name,
    body: "private",
  });
  await write("documents", { id, generation, name, body: "stale" }, 409);
  await write("publish", pub, 409);
  assert.equal((await read("editions/" + edition)).body, body);
  const send = {
    action: "send",
    key: -edition,
    operation: randomUUID(),
    quote: "Hello",
    body: "Discuss",
  };
  await read("thread", send);
  await read("thread", send);
  const discussion = "thread?key=-" + edition;
  const log = await write(discussion);
  assert.equal(log.messages.length, 1);
  await outside(discussion, undefined, 404);
  await outside("thread", send, 404);
  await write("thread", {
    action: "seen",
    key: -edition,
    id: log.messages[0].id,
  });
  assert.equal(
    (await write("home")).threads.find((t) => t.key === -edition).unread,
    0,
  );
  await write("thread", {
    ...send,
    key: reader[1],
    quote: "",
    operation: randomUUID(),
  });
  const dm = await read("thread?key=" + author[1]);
  assert.equal(dm.messages[0].body, send.body);
  assert.equal((await outside("thread?key=" + author[1])).messages.length, 0);
  await write("publish", {
    action: "restore",
    id,
    generation: newer.generation,
    edition,
  });
  const recovered = await write("documents/" + id);
  assert.equal(recovered.body, body);
  assert.equal(recovered.history.length, 2);
  await write("publish", { action: "revoke", id, member: reader[1] });
  await read(discussion, undefined, 404);
  await read("editions/" + edition, undefined, 404);
  assert.ok(!(await read("home")).shares.some((s) => s.id === edition));
  console.log(
    "Workspace isolation, snapshots, conflicts, restoration, messaging and revocation passed.",
  );
}
