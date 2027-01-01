import assert from "node:assert/strict";

export async function studioChecks(origin, author, reader, admin) {
  function client([cookie]) {
    return async (path, data, status = 200) => {
      const r = await fetch(origin + "/api/v1/" + path, {
        method: data === undefined ? "GET" : "POST",
        headers: {
          cookie,
          origin,
          "X-Nexus-Request": "1",
          "Content-Type": "application/json",
        },
        body: data === undefined ? undefined : JSON.stringify(data),
      });
      assert.equal(r.status, status, path + " returned " + r.status);
      if (r.headers.get("content-type")?.includes("json")) return r.json();
      return r.text();
    };
  }

  const authorCall = client(author);
  const readerCall = client(reader);
  const adminCall = client(admin);

  // 1. 8-slot room assignment and ICE server config.
  const authorRoom = await authorCall("studio/room");
  const readerRoom = await readerCall("studio/room");
  assert.equal(authorRoom.slots.length, 8);
  assert.ok(Array.isArray(authorRoom.ice_servers));
  const authorSlot = readerRoom.slots.find((s) => s.member_id === author[1]);
  const readerSlot = readerRoom.slots.find((s) => s.member_id === reader[1]);
  assert.ok(authorSlot && readerSlot);
  assert.notEqual(authorSlot.slot, readerSlot.slot);

  // 2. Publish a multi-file shared bundle (r1).
  const created = await authorCall("studio/bundles", {
    name: "Refactor: Presence Signaling",
    files: [
      { path: "refactor-plan.md", body: "# Presence\nKeep 8 slots.\n" },
      { path: "live.rs", body: "pub const SLOTS: usize = 8;\n" },
    ],
  });
  assert.ok(created.id > 0 && created.head_revision > 0);
  const listed = await readerCall("studio/bundles");
  assert.ok(listed.some((b) => b.id === created.id && b.file_count === 2));

  // 3. Submit two forked patches off the same base revision (r1).
  const p1 = await readerCall(`studio/bundles/${created.id}/patches`, {
    base_revision_id: created.head_revision,
    title: "Add speaking hold constant",
    description: "750 ms minimum hold avoids flicker.",
    files: [
      { path: "refactor-plan.md", body: "# Presence\nKeep 8 slots.\n" },
      {
        path: "live.rs",
        body: "pub const SLOTS: usize = 8;\npub const HOLD_MS: u64 = 750;\n",
      },
    ],
  });
  assert.equal(p1.node_id, "p1");

  const p2 = await readerCall(`studio/bundles/${created.id}/patches`, {
    base_revision_id: created.head_revision,
    title: "Document degraded flag",
    description: "Note signal icon overlay.",
    files: [
      {
        path: "refactor-plan.md",
        body: "# Presence\nKeep 8 slots.\nShow signal icon on lag.\n",
      },
      { path: "live.rs", body: "pub const SLOTS: usize = 8;\n" },
    ],
  });
  assert.equal(p2.node_id, "p2");

  const detail = await authorCall(`studio/bundles/${created.id}`);
  assert.equal(detail.timeline.length, 3);
  const p1Node = detail.timeline.find((n) => n.node_id === "p1");
  assert.equal(p1Node.parent, "r1");
  assert.ok(p1Node.diffs["live.rs"].some((d) => d.t === "add" && d.s.includes("HOLD_MS")));

  // 4. Export unified .patch text.
  const patchText = await readerCall(`studio/bundles/${created.id}/export/p1`);
  assert.ok(patchText.includes("--- a/live.rs"));
  assert.ok(patchText.includes("+++ b/live.rs"));
  assert.ok(patchText.includes("+pub const HOLD_MS: u64 = 750;"));

  // 5. Non-owner cannot apply; owner applies p1 -> r2, then rolls back to r1 -> r3.
  await readerCall(`studio/bundles/${created.id}/patches/${p1.id}/apply`, {}, 403);
  const applied = await authorCall(
    `studio/bundles/${created.id}/patches/${p1.id}/apply`,
    {},
  );
  assert.equal(applied.node_id, "r2");

  const rolled = await authorCall(
    `studio/bundles/${created.id}/revisions/${created.head_revision}/rollback`,
    {},
  );
  assert.equal(rolled.node_id, "r3");

  const afterRollback = await readerCall(`studio/bundles/${created.id}`);
  const head = afterRollback.timeline.find((n) => n.status === "head");
  assert.equal(head.node_id, "r3");
  assert.equal(
    head.files.find((f) => f.path === "live.rs").body,
    "pub const SLOTS: usize = 8;\n",
  );

  // 6. Bundle discussion and admin-gated web inference settings.
  await readerCall(`studio/bundles/${created.id}/messages`, {
    body: "Looks good after rollback check.",
    context_ref: "r3",
  });
  const withMsg = await authorCall(`studio/bundles/${created.id}`);
  assert.equal(withMsg.messages.length, 1);
  assert.equal(withMsg.messages[0].context_ref, "r3");

  await authorCall(`studio/bundles/${created.id}/ask`, { prompt: "Summarize" }, 400);
  await readerCall("admin/inference", undefined, 403);
  await adminCall("admin/inference", {
    enabled: true,
    base_url: "https://api.openai.com/v1",
    api_key: "sk-test-secret-never-echo",
    model: "gpt-4o-mini",
    daily_limit: 25,
  });
  const inf = await adminCall("admin/inference");
  assert.equal(inf.configured, true);
  assert.equal(inf.enabled, true);
  assert.equal(inf.daily_limit, 25);
  assert.ok(!JSON.stringify(inf).includes("sk-test-secret-never-echo"));
  await adminCall("admin/inference", null);
  assert.equal((await adminCall("admin/inference")).configured, false);

  console.log(
    "Studio 8-slot room, shared bundles, forked patches, rollback, .patch export, discussion, and admin inference passed.",
  );
}
