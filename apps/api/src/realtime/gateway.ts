import { RealtimeHandshakeSchema, type RealtimeServerEvents } from "@testpulse/shared";
import type { FastifyInstance } from "fastify";
import { Server, type ServerOptions } from "socket.io";
import type { RealtimeTicketStore } from "./ticket-store";

interface SocketData {
  userId: string;
}

interface GatewayOptions {
  webOrigin: string;
  tickets: Pick<RealtimeTicketStore, "redeem">;
  adapter?: ServerOptions["adapter"];
}

function invalidTicket(): Error & { data: { code: "TICKET_INVALID" } } {
  return Object.assign(new Error("Invalid realtime ticket"), {
    data: { code: "TICKET_INVALID" as const },
  });
}

export function registerRealtimeGateway(app: FastifyInstance, options: GatewayOptions) {
  const origin = new URL(options.webOrigin).origin;
  let closing = false;
  const io = new Server<Record<never, never>, RealtimeServerEvents, Record<never, never>, SocketData>(app.server, {
    ...(options.adapter ? { adapter: options.adapter } : {}),
    transports: ["websocket"],
    connectTimeout: 10_000,
    maxHttpBufferSize: 64 * 1024,
    cors: { origin, credentials: true },
    // CORS by itself does not enforce an Origin check on WebSocket upgrades.
    allowRequest: (request, callback) => callback(null, !closing && request.headers.origin === origin),
  });

  io.use((socket, next) => {
    const deny = () => {
      app.log.debug("Realtime authentication denied");
      next(invalidTicket());
    };
    const auth = RealtimeHandshakeSchema.safeParse(socket.handshake.auth);
    if (!auth.success) return deny();

    void options.tickets.redeem(auth.data.ticket).then(
      (userId) => {
        if (!userId || closing) return deny();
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

  // Close upgraded connections before Fastify waits for the HTTP server, then release adapter resources.
  app.addHook("preClose", async () => {
    closing = true;
    io.engine.close();
  });
  app.addHook("onClose", async () => {
    await io.close();
  });
  return io;
}
