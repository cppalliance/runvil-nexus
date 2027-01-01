// Scope: Send authenticated HTTP JSON requests and validate every reply through Valibot schemas.
// Excludes: Schema definitions belong to transport/schemas and WebSocket invalidation belongs to transport/live.

import * as v from "valibot";
import {
  draftSchema,
  emptyObjectSchema,
  errorEnvelopeSchema,
  homeSchema,
  inboxSchema,
  issuedInviteSchema,
  manifestSchema,
  memberSchema,
  publishResultSchema,
  redirectSchema,
  reviewedMemberSchema,
  reviewSchema,
  saveResultSchema,
  sessionSchema,
  settingsSchema,
  threadSchema,
  type Draft,
  type Home,
  type Inbox,
  type IssuedInvite,
  type ManifestReply,
  type Person,
  type PublishResult,
  type RedirectReply,
  type Review,
  type SaveResult,
  type Session,
  type Settings,
  type ThreadData,
} from "./schemas";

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
  const response = await fetch(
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
  const body: unknown = response.headers
    .get("content-type")
    ?.includes("application/json")
    ? await response.json()
    : null;
  if (!response.ok) {
    throw new RequestError(
      response.status,
      v.is(errorEnvelopeSchema, body)
        ? body.error
        : "Request failed. Refresh and try again.",
    );
  }
  return body;
}

export async function read<S extends v.GenericSchema>(
  schema: S,
  path: string,
  data?: unknown,
  member?: number,
): Promise<v.InferOutput<S>> {
  const result = v.safeParse(schema, await request(path, data, member));
  if (!result.success) {
    throw new Error("Unexpected server response. Refresh and try again.");
  }
  return result.output;
}

export interface NexusApi {
  session: () => Promise<Session>;
  people: (admin: boolean) => Promise<Person[]>;
  settings: () => Promise<Settings>;
  inbox: () => Promise<Inbox>;
  invite: (data: { email: string; manual: boolean }) => Promise<IssuedInvite>;
  login: (
    provider: string,
    data: {
      link: boolean;
      invite: string | null;
      transfer?: { id: number; revision: number };
    },
  ) => Promise<RedirectReply>;
  manifest: () => Promise<ManifestReply>;
  post: (path: string, data: unknown) => Promise<void>;
}

export const api: NexusApi = {
  session: (): Promise<Session> => read(sessionSchema, "/api/v1/me"),
  people: (admin: boolean): Promise<Person[]> =>
    admin
      ? read(v.array(reviewedMemberSchema), "/api/v1/people")
      : read(v.array(memberSchema), "/api/v1/people"),
  settings: (): Promise<Settings> => read(settingsSchema, "/api/v1/admin"),
  inbox: (): Promise<Inbox> => read(inboxSchema, "/api/v1/invitations"),
  invite: (data: { email: string; manual: boolean }): Promise<IssuedInvite> =>
    read(issuedInviteSchema, "/api/v1/invitations", data),
  login: (
    provider: string,
    data: {
      link: boolean;
      invite: string | null;
      transfer?: { id: number; revision: number };
    },
  ): Promise<RedirectReply> => read(redirectSchema, "/auth/login/" + provider, data),
  manifest: (): Promise<ManifestReply> =>
    read(manifestSchema, "/api/v1/admin/github-manifest", {}),
  async post(path: string, data: unknown): Promise<void> {
    await request(path, data);
  },
};

export interface WorkspaceApi {
  home: () => Promise<Home>;
  open: (id: number, before?: number) => Promise<Draft>;
  review: (id: number) => Promise<Review>;
  save: (
    name: string,
    body: string,
    id?: number,
    generation?: number,
  ) => Promise<SaveResult>;
  snapshot: (
    id: number,
    generation: number,
    note: string,
    readers: number[],
  ) => Promise<PublishResult>;
  revoke: (id: number, member: number) => Promise<PublishResult>;
  restore: (
    id: number,
    generation: number,
    edition: number,
  ) => Promise<PublishResult>;
  thread: (key: number, before?: number) => Promise<ThreadData>;
  seen: (key: number, id: number) => Promise<Record<string, never>>;
  mute: (key: number, muted: boolean) => Promise<Record<string, never>>;
  send: (
    key: number,
    body: string,
    quote: string,
    operation: string,
  ) => Promise<Record<string, never>>;
}

export function createWorkspaceApi(memberId: number): WorkspaceApi {
  const call = <S extends v.GenericSchema>(
    schema: S,
    path: string,
    data?: unknown,
  ): Promise<v.InferOutput<S>> => read(schema, "/api/v1/" + path, data, memberId);
  const publish = (data: unknown): Promise<PublishResult> =>
    call(publishResultSchema, "publish", data);
  const update = (data: unknown): Promise<Record<string, never>> =>
    call(emptyObjectSchema, "thread", data);
  return {
    home: (): Promise<Home> => call(homeSchema, "home"),
    open: (id: number, before?: number): Promise<Draft> =>
      call(draftSchema, "documents/" + id + (before ? "?before=" + before : "")),
    review: (id: number): Promise<Review> => call(reviewSchema, "editions/" + id),
    save: (
      name: string,
      body: string,
      id?: number,
      generation?: number,
    ): Promise<SaveResult> =>
      call(saveResultSchema, "documents", { name, body, id, generation }),
    snapshot: (
      id: number,
      generation: number,
      note: string,
      readers: number[],
    ): Promise<PublishResult> =>
      publish({ action: "snapshot", id, generation, note, readers }),
    revoke: (id: number, member: number): Promise<PublishResult> =>
      publish({ action: "revoke", id, member }),
    restore: (
      id: number,
      generation: number,
      edition: number,
    ): Promise<PublishResult> =>
      publish({ action: "restore", id, generation, edition }),
    thread: (key: number, before?: number): Promise<ThreadData> =>
      call(threadSchema, "thread?key=" + key + (before ? "&before=" + before : "")),
    seen: (key: number, id: number): Promise<Record<string, never>> =>
      update({ action: "seen", key, id }),
    mute: (key: number, muted: boolean): Promise<Record<string, never>> =>
      update({ action: "mute", key, muted }),
    send: (
      key: number,
      body: string,
      quote: string,
      operation: string,
    ): Promise<Record<string, never>> =>
      update({ action: "send", key, body, quote, operation }),
  };
}
