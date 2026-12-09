import {
  isRoleDowngrade,
  RealtimeProjectRequestSchema,
  type RealtimeClientEvents,
  type RealtimeServerEvents,
} from "@testpulse/shared";
import type { Server, Socket } from "socket.io";
import type { ProjectRoomAccess, ResolveProjectRoomAccess } from "../plugins/tenant-context";

type ServerEvents = Record<never, never>;
interface SocketData {
  userId: string;
}
export type RealtimeServer = Server<RealtimeClientEvents, RealtimeServerEvents, ServerEvents, SocketData>;
type ProjectSocket = Socket<RealtimeClientEvents, RealtimeServerEvents, ServerEvents, SocketData>;

export function projectRoom(projectId: string, version: number): string {
  return `project:${projectId}:v${version}`;
}

const maxRooms = 16;
const notFound = { ok: false, code: "NOT_FOUND" } as const;

interface Subscription {
  access?: ProjectRoomAccess;
  room?: string;
}

export function registerProjectRooms(
  io: RealtimeServer,
  resolve: ResolveProjectRoomAccess,
  refreshMs = 5_000,
): () => void {
  const sockets = new Map<ProjectSocket, Map<string, Subscription>>();
  let sweeping = false;

  io.on("connection", (socket) => {
    const subscriptions = new Map<string, Subscription>();
    socket.once("disconnect", () => sockets.delete(socket));

    socket.on("join:project", (body, ack) => {
      if (typeof ack !== "function") return;
      const request = RealtimeProjectRequestSchema.safeParse(body);
      if (!request.success) return ack(notFound);
      const { projectId } = request.data;
      const previous = subscriptions.get(projectId);
      if (previous && !previous.access) return ack({ ok: false, code: "BUSY" });
      if (!previous && subscriptions.size >= maxRooms) return ack({ ok: false, code: "LIMIT_REACHED" });

      const pending: Subscription = {};
      subscriptions.set(projectId, pending);
      sockets.set(socket, subscriptions);
      void (async () => {
        if (previous?.room) await socket.leave(previous.room);
        const access = await resolve(socket.data.userId, projectId);
        if (subscriptions.get(projectId) !== pending || !socket.connected) return ack(notFound);
        if (!access || access.projectId !== projectId) {
          subscriptions.delete(projectId);
          if (subscriptions.size === 0) sockets.delete(socket);
          return ack(notFound);
        }
        const room = projectRoom(projectId, access.realtimeAccessVersion);
        pending.room = room;
        await socket.join(room);
        if (subscriptions.get(projectId) !== pending || !socket.connected) {
          if (subscriptions.get(projectId)?.room !== room) await socket.leave(room);
          return ack(notFound);
        }
        pending.access = access;
        ack({ ok: true });
      })().catch(() => {
        if (subscriptions.get(projectId) === pending) subscriptions.delete(projectId);
        if (subscriptions.size === 0) sockets.delete(socket);
        socket.conn.close();
        ack({ ok: false, code: "UNAVAILABLE" });
      });
    });

    socket.on("leave:project", (body, ack) => {
      if (typeof ack !== "function") return;
      const request = RealtimeProjectRequestSchema.safeParse(body);
      if (!request.success) return ack(notFound);
      const { projectId } = request.data;
      const room = subscriptions.get(projectId)?.room;
      subscriptions.delete(projectId);
      if (subscriptions.size === 0) sockets.delete(socket);
      if (!room) return ack({ ok: true });
      void (async () => {
        await socket.leave(room);
        ack({ ok: true });
      })().catch(() => {
        socket.conn.close();
        ack({ ok: false, code: "UNAVAILABLE" });
      });
    });
  });

  async function refresh() {
    if (sweeping) return;
    sweeping = true;
    try {
      for (const [socket, subscriptions] of sockets) {
        for (const [projectId, subscription] of subscriptions) {
          const previous = subscription.access;
          if (!previous || !socket.connected) continue;
          let current: ProjectRoomAccess | null;
          try {
            current = await resolve(socket.data.userId, projectId);
          } catch {
            socket.conn.close();
            break;
          }
          if (!socket.connected || subscriptions.get(projectId) !== subscription) continue;
          if (current?.realtimeAccessVersion === previous.realtimeAccessVersion && current.role === previous.role) {
            continue;
          }
          await socket.leave(projectRoom(projectId, previous.realtimeAccessVersion));
          if (subscriptions.get(projectId) !== subscription) continue;
          subscriptions.delete(projectId);
          if (!current || isRoleDowngrade(previous.role, current.role)) {
            socket.emit("access:revoked", { projectId });
          } else {
            // Otherwise authorization remains valid but events could have been missed across the version change.
            // Closing the transport (not disconnecting the socket) lets the browser reconnect and catch up.
            socket.conn.close();
            break;
          }
        }
        if (subscriptions.size === 0) sockets.delete(socket);
      }
    } finally {
      sweeping = false;
    }
  }

  const timer = setInterval(() => {
    void refresh().catch(() => io.local.disconnectSockets(true));
  }, refreshMs);
  timer.unref();
  return () => clearInterval(timer);
}
