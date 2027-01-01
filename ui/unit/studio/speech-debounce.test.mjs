import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createSpeechDebouncer } from "../../src/studio/speech-debounce.ts";

describe("speech debouncer", () => {
  it("activates above threshold and holds for at least 750 ms to avoid flicker", () => {
    const debouncer = createSpeechDebouncer({ threshold: 0.05, holdMs: 750 });

    assert.equal(debouncer.sample(0.01, 0), false);
    assert.equal(debouncer.sample(0.06, 100), true);
    // Quiet brief pause within 750 ms keeps speaker icon steady.
    assert.equal(debouncer.sample(0.0, 500), true);
    assert.equal(debouncer.sample(0.0, 849), true);
    // Drops cleanly once the 750 ms hold elapses.
    assert.equal(debouncer.sample(0.0, 850), false);

    // Reset immediately clears speaking state (e.g. when user mutes mic).
    assert.equal(debouncer.sample(0.08, 900), true);
    assert.equal(debouncer.reset(), false);
    assert.equal(debouncer.isSpeaking(), false);
  });
});
