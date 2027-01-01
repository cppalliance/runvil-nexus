// Scope: Define runtime Valibot wire schemas and inferred TypeScript types for all Nexus HTTP responses.
// Excludes: HTTP transport framing belongs to transport/client and WebSocket reconnects belong to transport/live.

import * as v from "valibot";

const text = v.string();
const flag = v.boolean();
const num = v.number();
const strings = v.array(text);
const ids = v.array(num);

const personSchema = v.object({
  id: num,
  name: text,
  avatar: v.nullable(text),
  admin: flag,
  operator: flag,
  status: v.picklist(["active", "pending", "disabled"]),
});

const identityEntries = {
  email: v.nullable(text),
  verified: flag,
  providers: strings,
};

export const accountSchema = v.object({
  ...personSchema.entries,
  ...identityEntries,
  picture: v.nullable(text),
});

export const memberSchema = v.object({ ...personSchema.entries, joined: text });

export const reviewedMemberSchema = v.object({
  ...memberSchema.entries,
  ...identityEntries,
  revision: num,
  admission: text,
  decided: v.nullable(text),
});

export const sessionSchema = v.object({
  user: v.nullable(accountSchema),
  review: v.nullable(v.object({ revision: num, pending: num })),
  site: text,
  local: flag,
  demo: flag,
  claimed: flag,
  registration: v.picklist(["review", "closed", "automatic"]),
  configured: flag,
  available: strings,
  providers: strings,
});

export const settingsSchema = v.object({
  registered: strings,
  broker: flag,
  domains: strings,
  origin: text,
  version: text,
  events: v.array(
    v.object({
      actor: v.nullable(text),
      action: text,
      detail: text,
      date: text,
    }),
  ),
});

export const inboxSchema = v.object({
  items: v.array(
    v.object({
      id: num,
      email: text,
      sender: text,
      created: text,
      expires: text,
      finished: v.nullable(text),
      failure: v.nullable(text),
      status: v.picklist([
        "manual",
        "sent",
        "sending",
        "accepted",
        "failed",
        "expired",
        "revoked",
      ]),
    }),
  ),
  smtp: flag,
  from: v.nullable(text),
  host: v.nullable(text),
});

export const manualInviteSchema = v.object({
  id: num,
  status: v.literal("manual"),
  url: text,
  body: text,
});

export const issuedInviteSchema = v.union([
  manualInviteSchema,
  v.object({ id: num, status: v.picklist(["sent", "failed"]) }),
]);

export const redirectSchema = v.object({
  url: v.pipe(text, v.startsWith("https://")),
});

export const manifestSchema = v.object({
  state: text,
  manifest: v.looseObject({ url: text, callback_urls: strings }),
});

export const errorEnvelopeSchema = v.object({ error: text });

const workspaceMemberSchema = v.object({
  id: num,
  name: text,
  avatar: v.nullable(text),
  online: flag,
});

const workspaceFileSchema = v.object({
  id: num,
  name: text,
  modified: text,
  versions: num,
});

const workspaceShareSchema = v.object({
  id: num,
  name: text,
  version: num,
  owner: num,
  document: num,
  note: text,
  shared: text,
});

const threadSummarySchema = v.object({
  key: num,
  latest: num,
  name: text,
  sent: text,
  muted: flag,
  unread: num,
});

export const homeSchema = v.object({
  people: v.array(workspaceMemberSchema),
  files: v.array(workspaceFileSchema),
  shares: v.array(workspaceShareSchema),
  threads: v.array(threadSummarySchema),
});

const editionSchema = v.object({
  id: num,
  name: text,
  note: text,
  version: num,
  created: text,
  readers: ids,
});

export const draftSchema = v.object({
  generation: num,
  name: text,
  body: text,
  history: v.array(editionSchema),
});

export const reviewSchema = v.object({
  name: text,
  note: text,
  version: num,
  owner: num,
  document: num,
  body: text,
});

const messageSchema = v.object({
  id: num,
  sender: v.nullable(num),
  body: text,
  quote: text,
  sent: text,
});

export const threadSchema = v.object({
  messages: v.array(messageSchema),
  members: ids,
  viewers: ids,
});

export const saveResultSchema = v.object({ id: num, generation: num });
export const publishResultSchema = v.object({ edition: num });
export const emptyObjectSchema = v.object({});

export type Account = v.InferOutput<typeof accountSchema>;
export type Person = v.InferOutput<typeof memberSchema> &
  Partial<v.InferOutput<typeof reviewedMemberSchema>>;
export type Session = v.InferOutput<typeof sessionSchema>;
export type Settings = v.InferOutput<typeof settingsSchema>;
export type Inbox = v.InferOutput<typeof inboxSchema>;
export type ManualInvite = v.InferOutput<typeof manualInviteSchema>;
export type IssuedInvite = v.InferOutput<typeof issuedInviteSchema>;
export type RedirectReply = v.InferOutput<typeof redirectSchema>;
export type ManifestReply = v.InferOutput<typeof manifestSchema>;
export type Home = v.InferOutput<typeof homeSchema>;
export type Member = v.InferOutput<typeof workspaceMemberSchema>;
export type Draft = v.InferOutput<typeof draftSchema>;
export type Review = v.InferOutput<typeof reviewSchema>;
export type Message = v.InferOutput<typeof messageSchema>;
export type ThreadData = v.InferOutput<typeof threadSchema>;
export type SaveResult = v.InferOutput<typeof saveResultSchema>;
export type PublishResult = v.InferOutput<typeof publishResultSchema>;
