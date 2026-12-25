import * as v from "valibot";
import { read } from "./api";
const n = v.number(),
  s = v.string(),
  flag = v.boolean(),
  ids = v.array(n);
const member = v.object({
  id: n,
  name: s,
  avatar: v.nullable(s),
  online: flag,
});
const file = v.object({ id: n, name: s, modified: s, versions: n });
const share = v.object({
  id: n,
  name: s,
  version: n,
  owner: n,
  document: n,
  note: s,
  shared: s,
});
const summary = v.object({
  key: n,
  latest: n,
  name: s,
  sent: s,
  muted: flag,
  unread: n,
});
const home = v.object({
  people: v.array(member),
  files: v.array(file),
  shares: v.array(share),
  threads: v.array(summary),
});
const edition = v.object({
  id: n,
  name: s,
  note: s,
  version: n,
  created: s,
  readers: ids,
});
const draft = v.object({
  generation: n,
  name: s,
  body: s,
  history: v.array(edition),
});
const review = v.object({
  name: s,
  note: s,
  version: n,
  owner: n,
  document: n,
  body: s,
});
const message = v.object({
  id: n,
  sender: v.nullable(n),
  body: s,
  quote: s,
  sent: s,
});
const thread = v.object({
  messages: v.array(message),
  members: ids,
  viewers: ids,
});
export type Home = v.InferOutput<typeof home>;
export type Member = v.InferOutput<typeof member>;
export type Draft = v.InferOutput<typeof draft>;
export type Review = v.InferOutput<typeof review>;
export type Message = v.InferOutput<typeof message>;

export function workspaceApi(me: number) {
  const call = <T extends v.GenericSchema>(
    schema: T,
    path: string,
    data?: unknown,
  ) => read(schema, "/api/v1/" + path, data, me);
  const publish = (data: unknown) =>
    call(v.object({ edition: n }), "publish", data);
  const update = (data: unknown) => call(v.object({}), "thread", data);
  return {
    home: () => call(home, "home"),
    open: (id: number, before?: number) =>
      call(draft, "documents/" + id + (before ? "?before=" + before : "")),
    review: (id: number) => call(review, "editions/" + id),
    save: (name: string, body: string, id?: number, generation?: number) =>
      call(v.object({ id: n, generation: n }), "documents", {
        name,
        body,
        id,
        generation,
      }),
    snapshot: (
      id: number,
      generation: number,
      note: string,
      readers: number[],
    ) => publish({ action: "snapshot", id, generation, note, readers }),
    revoke: (id: number, member: number) =>
      publish({ action: "revoke", id, member }),
    restore: (id: number, generation: number, edition: number) =>
      publish({ action: "restore", id, generation, edition }),
    thread: (key: number, before?: number) =>
      call(thread, "thread?key=" + key + (before ? "&before=" + before : "")),
    seen: (key: number, id: number) => update({ action: "seen", key, id }),
    mute: (key: number, muted: boolean) =>
      update({ action: "mute", key, muted }),
    send: (key: number, body: string, quote: string, operation: string) =>
      update({ action: "send", key, body, quote, operation }),
  };
}
export type WorkspaceApi = ReturnType<typeof workspaceApi>;

// A fresh authorized snapshot repairs any number of missed notifications.
export function subscribe(
  me: number,
  edition: number,
  refresh: () => void,
  status: (online: boolean) => void,
  signal: AbortSignal,
) {
  let retry = 500,
    timer = 0,
    socket: WebSocket;
  function start() {
    if (signal.aborted) return;
    const url = new URL("/api/v1/live", location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("member", String(me));
    if (edition) url.searchParams.set("edition", String(edition));
    socket = new WebSocket(url);
    socket.onopen = () => {
      retry = 500;
      status(true);
      refresh();
    };
    socket.onmessage = (e) => {
      if (e.data === "refresh-v1") refresh();
    };
    socket.onclose = () => {
      if (signal.aborted) return;
      status(false);
      timer = window.setTimeout(start, retry + Math.random() * 400);
      retry = Math.min(20000, retry * 2);
    };
  }
  start();
  document.addEventListener(
    "visibilitychange",
    () => {
      if (!document.hidden) refresh();
    },
    { signal },
  );
  const fallback = window.setInterval(() => {
    if (!document.hidden) refresh();
  }, 30000);
  signal.addEventListener("abort", () => {
    socket.close();
    clearTimeout(timer);
    clearInterval(fallback);
  });
}
