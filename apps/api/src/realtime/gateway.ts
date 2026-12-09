import type { ResolveProjectRoomAccess } from "../plugins/tenant-context";
import { RealtimeHandshakeSchema } from "@testpulse/shared";
import type { FastifyInstance } from "fastify";
import { Server } from "socket.io";
import { registerProjectRooms, type RealtimeServer } from "./project-rooms";
import type { RealtimeTicketStore } from "./ticket-store";

interface GatewayOptions {
  webOrigin: string;
  tickets: Pick<RealtimeTicketStore, "redeem">;
  isAvailable?: () => boolean;
  projectAccess?: ResolveProjectRoomAccess;
  projectRecheckMs?: number;
}

function invalidTicket(): Error & { data: { code: "TICKET_INVALID" } } {
  return Object.assign(new Error("Invalid realtime ticket"), {
    data: { code: "TICKET_INVALID" as const },
  });
}

export function registerRealtimeGateway(app: FastifyInstance, options: GatewayOptions) {
  const origin = new URL(options.webOrigin).origin;
  let closing = false;
  const isAvailable = () => !closing && (options.isAvailable?.() ?? true);
  const io: RealtimeServer = new Server(app.server, {
    transports: ["websocket"],
    connectTimeout: 10_000,
    maxHttpBufferSize: 64 * 1024,
    cors: { origin, credentials: true },
    // CORS by itself does not enforce an Origin check on WebSocket upgrades.
    allowRequest: (request, callback) => callback(null, isAvailable() && request.headers.origin === origin),
  });

  io.use((socket, next) => {
    const deny = () => {
      app.log.debug("Realtime authentication denied");
      next(invalidTicket());
    };
    const auth = RealtimeHandshakeSchema.safeParse(socket.handshake.auth);
    if (!auth.success || !isAvailable()) return deny();

    void options.tickets.redeem(auth.data.ticket).then(
      (userId) => {
        if (!userId || !isAvailable()) return deny();
        socket.data.userId = userId;
        next();
      },
      () => {
        // Redis errors can carry command arguments; log no error object or handshake data.
        app.log.warn("Realtime ticket redemption unavailable");
        deny();
      },
    );
  });

  io.on("connection", (socket) => {
    // Both the Socket.IO memory and Redis adapters add local rooms synchronously.
    void (async () => {
      await socket.join(`user:${socket.data.userId}`);
    })().catch(() => socket.disconnect(true));
    app.log.debug({ clients: io.engine.clientsCount }, "Realtime client connected");
  });

  const stopProjectRooms = options.projectAccess
    ? registerProjectRooms(io, options.projectAccess, options.projectRecheckMs)
    : undefined;
  // Close upgraded connections before Fastify waits for the HTTP server, then release adapter resources.
  app.addHook("preClose", async () => {
    closing = true;
    stopProjectRooms?.();
    io.engine.close();
  });
  app.addHook("onClose", async () => {
    await io.close();
  });
  return io;
}
