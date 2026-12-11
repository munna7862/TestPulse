import { useTestDatabase } from "@testpulse/db/testing";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app";
import { loadApiEnv } from "../../src/env";
import { TestMailer } from "../../src/lib/mailer";
import { createUnsubscribeToken, verifyUnsubscribeToken } from "../../src/lib/unsubscribe-token";

const database = useTestDatabase();
// Low-entropy test value (not a real secret), at least 32 characters.
const SECRET = "u".repeat(40);

const baseEnv = {
  NODE_ENV: "production",
  JWT_ACCESS_SECRET: "test-access-secret-at-least-32-chars-long",
  JWT_REFRESH_SECRET: "test-refresh-secret-at-least-32-chars-long",
  AUTH_RATE_LIMIT_RECOVERY_PER_HOUR: "1000",
};

async function appWith(env: Record<string, string>): Promise<FastifyInstance> {
  const app = await buildApp({ env: loadApiEnv(env), db: database.db, mailer: new TestMailer(), logger: false });
  await app.ready();
  return app;
}

let app: FastifyInstance;
beforeAll(async () => {
  app = await appWith({ ...baseEnv, UNSUBSCRIBE_SIGNING_SECRET: SECRET });
});
afterAll(async () => {
  await app.close();
});

const unsubscribed = (userId: string) => database.db.emailUnsubscribe.findMany({ where: { userId } });

describe("one-click email unsubscribe", () => {
  it("[SC-NOT-017] checks a link without changing anything, then unsubscribes once by form or JSON", async () => {
    const user = await database.db.user.create({ data: { name: "Reader", email: "unsub-api@example.test" } });
    const token = createUnsubscribeToken(SECRET, user.id, "quarantine");

    const check = await app.inject({ method: "GET", url: `/api/v1/unsubscribe?token=${token}` });
    expect(check.statusCode).toBe(200);
    expect(check.json()).toEqual({ success: true, data: { category: "quarantine", unsubscribed: false } });
    await expect(unsubscribed(user.id)).resolves.toHaveLength(0);

    const oneClick = await app.inject({
      method: "POST",
      url: `/api/v1/unsubscribe?token=${token}`,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: "List-Unsubscribe=One-Click",
    });
    expect(oneClick.statusCode).toBe(200);
    expect(oneClick.json()).toEqual({ success: true, data: { category: "quarantine", unsubscribed: true } });

    const again = await app.inject({ method: "POST", url: `/api/v1/unsubscribe?token=${token}` });
    expect(again.statusCode, again.body).toBe(200);
    const rows = await unsubscribed(user.id);
    expect(rows.map((row) => row.category)).toEqual(["quarantine"]);
  });

  it("[SC-NOT-017] refuses forged, altered or malformed links, and every link when production has no secret", async () => {
    const user = await database.db.user.create({ data: { name: "Target", email: "unsub-forged@example.test" } });
    const valid = createUnsubscribeToken(SECRET, user.id, "mentions");
    const forged = createUnsubscribeToken("f".repeat(40), user.id, "mentions");
    const otherCategory = valid.replace(".mentions.", ".quarantine.");
    for (const token of [forged, otherCategory, "v1.not-a-uuid.mentions.sig", "v2." + valid.slice(3), "garbage"]) {
      const response = await app.inject({ method: "POST", url: `/api/v1/unsubscribe?token=${token}` });
      expect(response.statusCode, token).toBe(400);
    }
    await expect(unsubscribed(user.id)).resolves.toHaveLength(0);

    const unconfigured = await appWith(baseEnv);
    try {
      const response = await unconfigured.inject({ method: "POST", url: `/api/v1/unsubscribe?token=${valid}` });
      expect(response.statusCode).toBe(400);
    } finally {
      await unconfigured.close();
    }
    expect(verifyUnsubscribeToken(SECRET, valid)).toEqual({ userId: user.id, category: "mentions" });
    expect(verifyUnsubscribeToken(undefined, valid)).toBeNull();
  });

  it("[SC-NOT-017] answers a valid link for a deleted account the same way, without storing anything", async () => {
    const token = createUnsubscribeToken(SECRET, "019b0000-0000-7000-8000-0000000000aa", "quarantine");
    const response = await app.inject({ method: "POST", url: `/api/v1/unsubscribe?token=${token}` });
    expect(response.statusCode).toBe(200);
    await expect(
      database.db.emailUnsubscribe.count({ where: { userId: "019b0000-0000-7000-8000-0000000000aa" } }),
    ).resolves.toBe(0);
  });
});
