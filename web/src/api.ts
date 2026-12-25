import * as v from "valibot";

// Infer client types from the same schemas that check incoming JSON.
const text = v.string(),
  flag = v.boolean(),
  number = v.number(),
  strings = v.array(text);
const person = v.object({
  id: number,
  name: text,
  avatar: v.nullable(text),
  admin: flag,
  operator: flag,
  status: v.picklist(["active", "pending", "disabled"]),
});
const identity = {
  email: v.nullable(text),
  verified: flag,
  providers: strings,
};
const account = v.object({
  ...person.entries,
  ...identity,
  picture: v.nullable(text),
});
const member = v.object({ ...person.entries, joined: text });
const reviewed = v.object({
  ...member.entries,
  ...identity,
  revision: number,
  admission: text,
  decided: v.nullable(text),
});
const session = v.object({
  user: v.nullable(account),
  review: v.nullable(v.object({ revision: number, pending: number })),
  site: text,
  local: flag,
  demo: flag,
  claimed: flag,
  registration: v.picklist(["review", "closed", "automatic"]),
  configured: flag,
  available: strings,
  providers: strings,
});
const settings = v.object({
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
const inbox = v.object({
  items: v.array(
    v.object({
      id: number,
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
const manual = v.object({
  id: number,
  status: v.literal("manual"),
  url: text,
  body: text,
});
const issued = v.union([
  manual,
  v.object({ id: number, status: v.picklist(["sent", "failed"]) }),
]);
const redirect = v.object({ url: v.pipe(text, v.startsWith("https://")) });
const manifest = v.object({
  state: text,
  manifest: v.looseObject({ url: text, callback_urls: strings }),
});

export type Account = v.InferOutput<typeof account>;
export type Person = v.InferOutput<typeof member> &
  Partial<v.InferOutput<typeof reviewed>>;
export type Session = v.InferOutput<typeof session>;
export type Settings = v.InferOutput<typeof settings>;
export type Inbox = v.InferOutput<typeof inbox>;
export type Manual = v.InferOutput<typeof manual>;

export class RequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
async function request(
  path: string,
  data?: unknown,
  member?: number,
): Promise<unknown> {
  const headers = member ? { "X-Nexus-Member": String(member) } : undefined;
  const r = await fetch(
    path,
    data === undefined
      ? { cache: "no-store", headers }
      : {
          method: "POST",
          headers: {
            ...headers,
            "X-Nexus-Request": "1",
            "Content-Type": "application/json",
          },
          body: JSON.stringify(data),
        },
  );
  const response: unknown = r.headers
    .get("content-type")
    ?.includes("application/json")
    ? await r.json()
    : null;
  if (!r.ok)
    throw new RequestError(
      r.status,
      v.is(v.object({ error: text }), response)
        ? response.error
        : "Request failed. Refresh and try again.",
    );
  return response;
}

export async function read<S extends v.GenericSchema>(
  schema: S,
  path: string,
  data?: unknown,
  member?: number,
): Promise<v.InferOutput<S>> {
  const result = v.safeParse(schema, await request(path, data, member));
  if (!result.success)
    throw Error("Unexpected server response. Refresh and try again.");
  return result.output;
}

export const api = {
  session: () => read(session, "/api/v1/me"),
  people: (admin: boolean): Promise<Person[]> =>
    admin
      ? read(v.array(reviewed), "/api/v1/people")
      : read(v.array(member), "/api/v1/people"),
  settings: () => read(settings, "/api/v1/admin"),
  inbox: () => read(inbox, "/api/v1/invitations"),
  invite: (data: { email: string; manual: boolean }) =>
    read(issued, "/api/v1/invitations", data),
  login: (
    provider: string,
    data: {
      link: boolean;
      invite: string | null;
      transfer?: { id: number; revision: number };
    },
  ) => read(redirect, "/auth/login/" + provider, data),
  manifest: () => read(manifest, "/api/v1/admin/github-manifest", {}),
  async post(path: string, data: unknown): Promise<void> {
    await request(path, data);
  },
};
