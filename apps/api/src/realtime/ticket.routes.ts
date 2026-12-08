import type { PrismaClient } from "@testpulse/db";
import { ApiFailureSchema, RealtimeTicketResponseSchema } from "@testpulse/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { ApiEnv } from "../env";
import { createAuthMiddleware } from "../modules/auth/auth.middleware";
import type { RateLimitStore } from "../modules/auth/rate-limiter";
import type { RealtimeTicketStore } from "./ticket-store";

export function realtimeTicketRoutes(
  db: PrismaClient,
  env: ApiEnv,
  rateLimitStore: RateLimitStore,
  tickets: Pick<RealtimeTicketStore, "issue"> | undefined,
): FastifyPluginAsyncZod {
  const { authenticateCookieUser } = createAuthMiddleware(db, env, rateLimitStore);
  const origin = new URL(env.WEB_ORIGIN).origin;

  return async (app) => {
    app.post("/api/v1/realtime/ticket", {
      schema: { response: { 200: RealtimeTicketResponseSchema, 403: ApiFailureSchema, 503: ApiFailureSchema } },
      onRequest: async (_request, reply) => {
        reply.header("Cache-Control", "no-store");
      },
      preHandler: authenticateCookieUser,
      handler: async (request, reply) => {
        if (request.headers.origin !== origin) {
          return reply.code(403).send({
            success: false,
            error: { code: "FORBIDDEN", message: "Origin is not permitted.", requestId: request.id },
          });
        }

        if (tickets && request.authUser) {
          try {
            return await tickets.issue(request.authUser.id);
          } catch {
            // Redis command errors can include their arguments. Never log them on this path.
            request.log.warn("Realtime ticket storage unavailable");
          }
        }

        return reply.code(503).send({
          success: false,
          error: {
            code: "SERVICE_UNAVAILABLE",
            message: "Realtime ticket service unavailable.",
            requestId: request.id,
          },
        });
      },
    });
  };
}
