import { unsubscribeFromEmail, type PrismaClient } from "@testpulse/db";
import { UnsubscribeBodySchema, UnsubscribeQuerySchema, UnsubscribeResponseSchema } from "@testpulse/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { ApiEnv } from "../../env";
import { unsubscribeSigningSecret, verifyUnsubscribeToken } from "../../lib/unsubscribe-token";
import { byIp, rateLimitHook, type RateLimitStore } from "../auth/rate-limiter";

export interface UnsubscribeRoutesOptions {
  db: PrismaClient;
  env: ApiEnv;
  rateLimitStore: RateLimitStore;
}

/**
 * One-click email unsubscribe (docs/api/rest-api.md, P07-S02 task 5). Public: the signed token is the credential.
 * GET only checks a link, because mail scanners open links; POST records the unsubscribe and is what RFC 8058
 * `List-Unsubscribe-Post: List-Unsubscribe=One-Click` sends. An invalid token is a plain 400 that names nothing.
 */
export function unsubscribeRoutes({ db, env, rateLimitStore }: UnsubscribeRoutesOptions): FastifyPluginAsyncZod {
  return async (app) => {
    const secret = unsubscribeSigningSecret(env);
    const limit = rateLimitHook(rateLimitStore, [
      { bucket: "unsubscribe:ip", key: byIp, max: env.AUTH_RATE_LIMIT_RECOVERY_PER_HOUR, windowMs: 60 * 60_000 },
    ]);

    // Mail clients send the one-click request as a form; only the fixed `List-Unsubscribe=One-Click` field is read.
    app.addContentTypeParser(
      "application/x-www-form-urlencoded",
      { parseAs: "string", bodyLimit: 1024 },
      (_, body, done) => {
        const params = new URLSearchParams(String(body));
        done(null, Object.fromEntries(params.entries()));
      },
    );

    const tokenOrReject = (token: string) => {
      const verified = verifyUnsubscribeToken(secret, token);
      if (!verified) throw app.httpErrors.badRequest("This unsubscribe link is not valid.");
      return verified;
    };

    app.get(
      "/api/v1/unsubscribe",
      {
        preHandler: limit,
        schema: { querystring: UnsubscribeQuerySchema, response: { 200: UnsubscribeResponseSchema } },
      },
      async (request) => {
        const { category } = tokenOrReject(request.query.token);
        return { success: true as const, data: { category, unsubscribed: false } };
      },
    );

    app.post(
      "/api/v1/unsubscribe",
      {
        preHandler: limit,
        schema: {
          querystring: UnsubscribeQuerySchema,
          body: UnsubscribeBodySchema,
          response: { 200: UnsubscribeResponseSchema },
        },
      },
      async (request) => {
        const { userId, category } = tokenOrReject(request.query.token);
        await unsubscribeFromEmail(db, userId, category);
        return { success: true as const, data: { category, unsubscribed: true } };
      },
    );
  };
}
