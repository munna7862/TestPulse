import {
  type RealtimeClientEvents,
  RealtimeProjectRequestSchema,
  type RealtimeServerEvents,
  RealtimeTicketResponseSchema,
  RunRealtimeEventSchema,
} from "@testpulse/shared";
import { io, type Socket } from "socket.io-client";
import { ApiClientError, createApiClient } from "./api-client";

type Client = Socket<RealtimeServerEvents, RealtimeClientEvents>;
const request = createApiClient();

function socketOrigin(endpoint: string): string | undefined {
  try {
    const url = new URL(endpoint);
    if (url.username || url.password || url.search || url.hash || url.pathname !== "/") return;
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.protocol === "https:" || (loopback && url.protocol === "http:")) return url.origin;
  } catch {
    // The REST dashboard is usable when live updates are not configured.
  }
}

/** Project-scoped connection; live messages only tell the caller to refetch authoritative REST data. */
export function watchProjectRuns({
  endpoint,
  projectId,
  runId,
  catchUp,
  accessChanged,
}: {
  endpoint: string;
  projectId: string;
  runId?: string;
  catchUp: () => void;
  accessChanged: () => void;
}): () => void {
  const origin = socketOrigin(endpoint);
  if (!origin) return () => undefined;

  let stopped = false;
  let current: Client | undefined;
  let pending: AbortController | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let update: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  // Bound the history across reconnects without retaining any event payloads.
  const seen = new Set<string>();

  function refreshSoon() {
    if (update !== undefined) return;
    update = setTimeout(() => {
      update = undefined;
      if (!stopped) catchUp();
    }, 150);
  }

  function reconnect() {
    if (stopped || retry !== undefined) return;
    const delay = Math.min(30_000, 500 * 2 ** Math.min(failures++, 6));
    retry = setTimeout(
      () => {
        retry = undefined;
        void connect();
      },
      delay * (0.75 + Math.random() * 0.25),
    );
  }

  async function connect() {
    const attempt = new AbortController();
    pending = attempt;
    try {
      const { ticket } = await request({
        path: "/api/v1/realtime/ticket",
        schema: RealtimeTicketResponseSchema,
        method: "POST",
        signal: AbortSignal.any([attempt.signal, AbortSignal.timeout(8_000)]),
      });
      if (stopped || attempt.signal.aborted) return;
      const socket: Client = io(origin, {
        autoConnect: false,
        forceNew: true,
        reconnection: false,
        transports: ["websocket"],
        auth: { ticket },
        timeout: 8_000,
      });
      current = socket;
      let joined = false;
      const active = () => !stopped && current === socket;
      const close = (tryAgain: boolean) => {
        if (!active()) return;
        current = undefined;
        socket.disconnect();
        if (tryAgain) reconnect();
      };
      socket.on("connect_error", () => close(true));
      // Explicit server disconnects (including Redis loss) also need a new ticket.
      socket.on("disconnect", () => close(true));
      socket.on("connect", async () => {
        try {
          const reply: unknown = await socket.timeout(4_000).emitWithAck("join:project", { projectId });
          if (!active()) return;
          if (typeof reply !== "object" || !reply || !("ok" in reply)) return close(true);
          if (reply.ok === true) {
            joined = true;
            failures = 0;
            refreshSoon(); // Close the gap before the initial join and every rejoin.
          } else if (reply.ok === false && "code" in reply && reply.code === "NOT_FOUND") {
            accessChanged();
            close(false);
          } else {
            close(true);
          }
        } catch {
          close(true);
        }
      });
      socket.on("access:revoked", (value) => {
        const event = RealtimeProjectRequestSchema.safeParse(value);
        if (!active() || !event.success || event.data.projectId !== projectId) return;
        clearTimeout(update);
        update = undefined;
        accessChanged();
        close(true); // A downgrade may still permit reading after reauthorization.
      });
      for (const type of ["run:started", "run:progress", "run:completed"] as const) {
        socket.on(type, (value: unknown) => {
          if (!joined || !active()) return;
          const event = RunRealtimeEventSchema.safeParse(value);
          if (!event.success || event.data.type !== type || event.data.projectId !== projectId) return;
          if (runId !== undefined && event.data.payload.runId !== runId) return;
          const { eventId } = event.data;
          if (seen.delete(eventId)) {
            seen.add(eventId);
            return;
          }
          seen.add(eventId);
          if (seen.size > 512) {
            const oldest = seen.values().next().value;
            if (oldest !== undefined) seen.delete(oldest);
          }
          refreshSoon();
        });
      }
      socket.connect();
    } catch (error) {
      if (stopped || attempt.signal.aborted) return;
      if (error instanceof ApiClientError && [401, 403].includes(error.status)) return;
      reconnect();
    } finally {
      if (pending === attempt) pending = undefined;
    }
  }

  void connect();
  return () => {
    stopped = true;
    pending?.abort();
    clearTimeout(retry);
    clearTimeout(update);
    current?.disconnect();
  };
}
