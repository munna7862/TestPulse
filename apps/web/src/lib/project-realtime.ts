import {
  AnnotationCreatedEventSchema,
  FlakyStateRealtimeEventSchema,
  QuarantineChangedEventSchema,
  type RealtimeClientEvents,
  RealtimeProjectRequestSchema,
  type RealtimeServerEvents,
  RealtimeTicketResponseSchema,
  RunRealtimeEventSchema,
} from "@testpulse/shared";
import { io, type Socket } from "socket.io-client";
import { ApiClientError, createApiClient } from "./api-client";
import { relayNotificationHint } from "./notification-hints";
import { trackRealtimeConnection } from "./realtime-status";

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
export function watchProject({
  endpoint,
  projectId,
  runId,
  flaky,
  catchUp,
  accessChanged,
  degradedChanged,
}: {
  endpoint: string;
  projectId: string;
  runId?: string;
  flaky?: { orgId: string; testCaseId?: string };
  catchUp: () => void;
  accessChanged: () => void;
  degradedChanged?: (enabled: boolean) => void;
}): () => void {
  const origin = socketOrigin(endpoint);
  // Without a socket origin this page only polls; the header then claims nothing about live updates.
  const connection = trackRealtimeConnection();
  if (!origin) connection.release();

  let stopped = false;
  let current: Client | undefined;
  let pending: AbortController | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let update: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  let outage: ReturnType<typeof setTimeout> | undefined;
  let polling: ReturnType<typeof setInterval> | undefined;
  // Bound the history across reconnects without retaining any event payloads.
  const seen = new Set<string>();

  function waitForLive() {
    if (stopped || outage !== undefined || polling !== undefined) return;
    outage = setTimeout(() => {
      outage = undefined;
      polling = setInterval(catchUp, 5_000);
      connection.set("polling");
      degradedChanged?.(true);
      catchUp();
    }, 15_000);
  }

  function stopPolling() {
    clearTimeout(outage);
    outage = undefined;
    if (polling !== undefined) {
      clearInterval(polling);
      polling = undefined;
      degradedChanged?.(false);
    }
  }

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
    if (stopped || !origin) return;
    const attempt = new AbortController();
    pending = attempt;
    try {
      const { ticket } = await request({
        path: "/api/v1/realtime/ticket",
        schema: RealtimeTicketResponseSchema,
        rawSuccess: true,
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
      const close = (tryAgain: boolean, deferPolling = false) => {
        if (!active()) return;
        current = undefined;
        socket.disconnect();
        if (tryAgain) {
          if (polling === undefined) connection.set("connecting");
          if (!deferPolling) waitForLive();
          reconnect();
        } else {
          stopPolling();
          connection.release();
        }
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
            stopPolling();
            connection.set("live");
            refreshSoon(); // Close the gap before the initial join and every rejoin.
          } else if (reply.ok === false && "code" in reply && reply.code === "NOT_FOUND") {
            clearTimeout(update);
            update = undefined;
            close(false);
            accessChanged();
          } else {
            close(true);
          }
        } catch {
          close(true);
        }
      });
      // The server joins every socket to the user's own room; pass bell hints on without changing this page.
      socket.on("notification:new", (value: unknown) => {
        if (active()) relayNotificationHint(value);
      });
      socket.on("access:revoked", (value) => {
        const event = RealtimeProjectRequestSchema.safeParse(value);
        if (!active() || !event.success || event.data.projectId !== projectId) return;
        clearTimeout(update);
        update = undefined;
        stopPolling();
        accessChanged();
        close(true, true); // A downgrade may still permit reading after reauthorization.
      });
      function refreshUnseen(eventId: string) {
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
      }
      if (flaky) {
        socket.on("testcase:flaky-changed", (value: unknown) => {
          if (!joined || !active()) return;
          const event = FlakyStateRealtimeEventSchema.safeParse(value);
          if (!event.success || event.data.projectId !== projectId || event.data.orgId !== flaky.orgId) return;
          if (flaky.testCaseId !== undefined && event.data.payload.testCaseId !== flaky.testCaseId) return;
          refreshUnseen(event.data.eventId);
        });
        const caseId = flaky.testCaseId;
        if (caseId) {
          socket.on("annotation:created", (value: unknown) => {
            if (!joined || !active()) return;
            const event = AnnotationCreatedEventSchema.safeParse(value);
            if (!event.success || event.data.projectId !== projectId || event.data.orgId !== flaky.orgId) return;
            if (event.data.payload.testCaseId !== caseId) return;
            refreshUnseen(event.data.eventId);
          });
          socket.on("quarantine:changed", (value: unknown) => {
            if (!joined || !active()) return;
            const event = QuarantineChangedEventSchema.safeParse(value);
            if (!event.success || event.data.projectId !== projectId || event.data.orgId !== flaky.orgId) return;
            if (event.data.payload.testCaseId !== caseId) return;
            refreshUnseen(event.data.eventId);
          });
        }
      } else {
        for (const type of ["run:started", "run:progress", "run:completed"] as const) {
          socket.on(type, (value: unknown) => {
            if (!joined || !active()) return;
            const event = RunRealtimeEventSchema.safeParse(value);
            if (!event.success || event.data.type !== type || event.data.projectId !== projectId) return;
            if (runId !== undefined && event.data.payload.runId !== runId) return;
            refreshUnseen(event.data.eventId);
          });
        }
      }
      socket.connect();
    } catch (error) {
      if (stopped || attempt.signal.aborted) return;
      if (error instanceof ApiClientError && [401, 403].includes(error.status)) {
        stopPolling();
        connection.release();
        if (flaky) accessChanged();
        return;
      }
      waitForLive();
      reconnect();
    } finally {
      if (pending === attempt) pending = undefined;
    }
  }

  waitForLive();
  void connect();
  return () => {
    stopped = true;
    connection.release();
    stopPolling();
    pending?.abort();
    clearTimeout(retry);
    clearTimeout(update);
    current?.disconnect();
  };
}

export const watchProjectRuns = watchProject;
