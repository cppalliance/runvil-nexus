import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as v from "valibot";
import {
  bundleDetailSchema,
  draftSchema,
  homeSchema,
  serverSignalSchema,
  sessionSchema,
  studioRoomSchema,
} from "../../src/transport/schemas.ts";

describe("wire schemas", () => {
  it("accepts a valid session payload and rejects wrong scalar types", () => {
    const valid = {
      user: {
        id: 1,
        name: "Owner",
        avatar: null,
        picture: null,
        email: "owner@example.org",
        verified: true,
        admin: true,
        operator: false,
        status: "active",
        providers: ["operator"],
      },
      review: { revision: 4, pending: 1 },
      site: "Runvil Nexus",
      local: true,
      demo: true,
      claimed: true,
      registration: "review",
      configured: true,
      available: ["github"],
      providers: ["github"],
    };

    assert.equal(v.safeParse(sessionSchema, valid).success, true);
    const bad = { ...valid, user: { ...valid.user, admin: "false" } };
    assert.equal(v.safeParse(sessionSchema, bad).success, false);
  });

  it("validates home and draft payloads", () => {
    assert.equal(
      v.safeParse(homeSchema, {
        people: [{ id: 1, name: "Alice", avatar: null, online: true }],
        files: [{ id: 3, name: "plan.md", modified: "2027-01-01", versions: 1 }],
        shares: [],
        threads: [],
      }).success,
      true,
    );
    assert.equal(
      v.safeParse(draftSchema, {
        generation: 2,
        name: "plan.md",
        body: "# Plan",
        history: [],
      }).success,
      true,
    );
  });

  it("validates studio room, bundle detail, and signaling events", () => {
    assert.equal(
      v.safeParse(studioRoomSchema, {
        slots: [
          {
            slot: 1,
            member_id: 1,
            name: "Vinnie",
            avatar: null,
            connected: true,
            muted: false,
            cam_off: false,
            speaking: false,
            degraded: false,
            viewing_bundle: 5,
          },
        ],
        ice_servers: [{ urls: "stun:stun.l.google.com:19302" }],
      }).success,
      true,
    );
    assert.equal(
      v.safeParse(serverSignalSchema, {
        type: "rtc",
        from_member: 2,
        kind: "offer",
        payload: { sdp: "v=0" },
      }).success,
      true,
    );
    assert.equal(
      v.safeParse(bundleDetailSchema, {
        id: 1,
        name: "Presence",
        owner: 1,
        owner_name: "Vinnie",
        head_revision_id: 1,
        timeline: [],
        viewers: [],
        messages: [],
        inference_configured: false,
      }).success,
      true,
    );
  });
});
