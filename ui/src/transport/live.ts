// Scope: Maintain a reconnecting WebSocket invalidation channel bound to one member and optional edition.
// Excludes: Fetching authorized workspace snapshots belongs to transport/client and workspace/workspace.

export function subscribeLive(
  memberId: number,
  editionId: number,
  onRefresh: () => void,
  onStatus: (online: boolean) => void,
  signal: AbortSignal,
): void {
  let retryDelayMs = 500;
  let retryTimer = 0;
  let socket: WebSocket | undefined;

  function connect(): void {
    if (signal.aborted) return;
    const url = new URL("/api/v1/live", location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("member", String(memberId));
    if (editionId) url.searchParams.set("edition", String(editionId));
    socket = new WebSocket(url);
    socket.onopen = () => {
      retryDelayMs = 500;
      onStatus(true);
      onRefresh();
    };
    socket.onmessage = (event) => {
      if (event.data === "refresh-v1") onRefresh();
    };
    socket.onclose = () => {
      if (signal.aborted) return;
      onStatus(false);
      retryTimer = window.setTimeout(
        connect,
        retryDelayMs + Math.random() * 400,
      );
      retryDelayMs = Math.min(20_000, retryDelayMs * 2);
    };
  }

  connect();
  document.addEventListener(
    "visibilitychange",
    () => {
      if (!document.hidden) onRefresh();
    },
    { signal },
  );
  const fallbackTimer = window.setInterval(() => {
    if (!document.hidden) onRefresh();
  }, 30_000);
  signal.addEventListener("abort", () => {
    socket?.close();
    clearTimeout(retryTimer);
    clearInterval(fallbackTimer);
  });
}
