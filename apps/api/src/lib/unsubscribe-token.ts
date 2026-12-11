import crypto from "node:crypto";
import { EmailCategorySchema, type EmailCategory } from "@testpulse/shared";
import { z } from "zod";
import type { ApiEnv } from "../env";

const DEV_UNSUBSCRIBE_SIGNING_SECRET = "dev-unsubscribe-signing-secret-32-chars!!";
const VERSION = "v1";

/** The secret that signs unsubscribe links, or none in production when it is not configured. */
export function unsubscribeSigningSecret(env: Pick<ApiEnv, "NODE_ENV" | "UNSUBSCRIBE_SIGNING_SECRET">) {
  return env.UNSUBSCRIBE_SIGNING_SECRET ?? (env.NODE_ENV === "production" ? undefined : DEV_UNSUBSCRIBE_SIGNING_SECRET);
}

function signature(secret: string, userId: string, category: EmailCategory): string {
  return crypto.createHmac("sha256", secret).update(`unsubscribe:${VERSION}:${userId}:${category}`).digest("base64url");
}

/**
 * Builds the token in a one-click unsubscribe link: `v1.<userId>.<category>.<HMAC>`. It does not expire, so links in
 * old email keep working; rotating the secret retires every link at once.
 */
export function createUnsubscribeToken(secret: string, userId: string, category: EmailCategory): string {
  return [VERSION, userId, category, signature(secret, userId, category)].join(".");
}

/** Returns the user and category a token was signed for, or null for anything forged, altered or malformed. */
export function verifyUnsubscribeToken(
  secret: string | undefined,
  token: string,
): { userId: string; category: EmailCategory } | null {
  if (!secret) return null;
  const parts = token.split(".");
  if (parts.length !== 4 || parts[0] !== VERSION) return null;
  const [, userId = "", rawCategory, given = ""] = parts;
  const category = EmailCategorySchema.safeParse(rawCategory);
  if (!category.success || !z.uuid().safeParse(userId).success) return null;
  const expected = Buffer.from(signature(secret, userId, category.data));
  const actual = Buffer.from(given);
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
  return { userId, category: category.data };
}
