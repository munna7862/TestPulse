import { createHash, randomBytes } from "node:crypto";
import { RealtimeTicketSchema, type RealtimeTicketResponse } from "@testpulse/shared";
import type { Redis } from "../lib/redis";

const TTL_SECONDS = 60;

function ticketKey(ticket: string): string {
  return `tp:ticket:${createHash("sha256").update(ticket).digest("hex")}`;
}

export class RealtimeTicketStore {
  constructor(private readonly redis: Pick<Redis, "set" | "getdel">) {}

  async issue(userId: string): Promise<RealtimeTicketResponse> {
    const ticket = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + TTL_SECONDS * 1_000).toISOString();
    if ((await this.redis.set(ticketKey(ticket), userId, "EX", TTL_SECONDS, "NX")) !== "OK") {
      throw new Error("Could not store realtime ticket");
    }
    return { ticket, expiresAt };
  }

  /** Consume and return the user in one Redis command, even across API instances. */
  async redeem(ticket: unknown): Promise<string | null> {
    const parsed = RealtimeTicketSchema.safeParse(ticket);
    return parsed.success ? this.redis.getdel(ticketKey(parsed.data)) : null;
  }
}
