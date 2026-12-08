import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { createRedis } from "../../src/lib/redis";
import { RealtimeTicketStore } from "../../src/realtime/ticket-store";

it("[SC-RT-012] stores an expiring hash and allows one concurrent redemption", async () => {
  const redis = createRedis(process.env.REDIS_URL ?? "");
  const peer = createRedis(process.env.REDIS_URL ?? "");
  const store = new RealtimeTicketStore(redis);
  const other = new RealtimeTicketStore(peer);
  const userId = crypto.randomUUID();
  let expiryKey: string | undefined;
  try {
    const first = await store.issue(userId);
    const key = `tp:ticket:${createHash("sha256").update(first.ticket).digest("hex")}`;
    expect(await redis.ttl(key)).toBeGreaterThanOrEqual(58);
    expect(await redis.ttl(key)).toBeLessThanOrEqual(60);
    expect(Date.parse(first.expiresAt)).toBeGreaterThan(Date.now() + 57_000);
    expect(await redis.exists(`tp:ticket:${first.ticket}`)).toBe(0);
    const winners = await Promise.all([store.redeem(first.ticket), other.redeem(first.ticket)]);
    expect(winners.filter((value) => value === userId)).toHaveLength(1);
    expect(winners.filter((value) => value === null)).toHaveLength(1);
    expect(await store.redeem("malformed")).toBeNull();

    const expiring = await store.issue(userId);
    const expiringKey = `tp:ticket:${createHash("sha256").update(expiring.ticket).digest("hex")}`;
    expiryKey = expiringKey;
    await redis.pexpire(expiryKey, 1);
    await expect.poll(() => redis.exists(expiringKey)).toBe(0);
    expect(await other.redeem(expiring.ticket)).toBeNull();
  } finally {
    if (expiryKey) await redis.del(expiryKey).catch(() => undefined);
    peer.disconnect();
    redis.disconnect();
  }
});
