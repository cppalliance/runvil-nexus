import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createAutosaveController } from "../../src/workspace/autosave.ts";

function fakeTimers() {
  let nextId = 1;
  const scheduled = new Map();
  return {
    timers: {
      setTimeout(fn, ms) {
        const id = nextId++;
        scheduled.set(id, { fn, ms });
        return id;
      },
      clearTimeout(id) {
        scheduled.delete(id);
      },
    },
    fireAll() {
      const entries = [...scheduled.entries()];
      scheduled.clear();
      for (const [, entry] of entries) entry.fn();
    },
    count: () => scheduled.size,
  };
}

describe("autosave controller", () => {
  it("keeps later edits dirty until a second save confirms them", async () => {
    const clock = fakeTimers();
    const draft = { name: "plan.md", body: "v1", generation: 1 };
    const phases = [];
    const sent = [];
    let releaseFirst;
    const firstGate = new Promise((resolve) => {
      releaseFirst = resolve;
    });

    const controller = createAutosaveController({
      draft,
      timers: clock.timers,
      isConflict: () => false,
      onPhase: (p) => phases.push(p),
      onError: () => {},
      async save(name, body, generation) {
        sent.push({ name, body, generation });
        if (sent.length === 1) await firstGate;
        return { generation: generation + 1 };
      },
    });

    controller.change("v2");
    assert.equal(controller.dirty(), true);
    const flushPromise = controller.flush();
    // Edit arrives while v2 is still in flight.
    controller.change("v3");
    releaseFirst();
    await flushPromise;

    assert.deepEqual(sent, [
      { name: "plan.md", body: "v2", generation: 1 },
      { name: "plan.md", body: "v3", generation: 2 },
    ]);
    assert.equal(draft.generation, 3);
    assert.equal(controller.dirty(), false);
    assert.equal(controller.phase(), "saved");
    assert.ok(phases.includes("saving"));
  });

  it("stops automatic retries on 409 conflict and resumes after transient errors", async () => {
    const clock = fakeTimers();
    const draft = { name: "plan.md", body: "v1", generation: 1 };
    let mode = "transient";
    const errors = [];

    const controller = createAutosaveController({
      draft,
      timers: clock.timers,
      isConflict: (err) => err instanceof Error && err.message === "409",
      onPhase: () => {},
      onError: (err) => errors.push(err),
      async save(_name, _body, generation) {
        if (mode === "transient") throw new Error("network");
        if (mode === "conflict") throw new Error("409");
        return { generation: generation + 1 };
      },
    });

    controller.change("v2");
    await assert.rejects(() => controller.flush(), /network/);
    assert.equal(controller.phase(), "error");
    assert.equal(controller.dirty(), true);

    mode = "ok";
    controller.resume();
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(controller.phase(), "saved");
    assert.equal(draft.generation, 2);

    mode = "conflict";
    controller.change("v3");
    await assert.rejects(() => controller.flush(), /409/);
    assert.equal(controller.phase(), "conflict");
    // Edits while conflicted must not clear the conflict or schedule timers.
    controller.change("v4");
    assert.equal(clock.count(), 0);
    controller.discard();
    assert.equal(draft.body, "v2");
    assert.equal(controller.phase(), "saved");
    assert.equal(errors.length, 0);
  });
});
