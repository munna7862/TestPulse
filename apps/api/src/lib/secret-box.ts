import crypto from "node:crypto";
import type { ApiEnv } from "../env";

const VERSION = "v1";
const DEV_KEY = crypto.createHash("sha256").update("testpulse-dev-webhook-secret-key").digest();

/** The key that encrypts webhook secrets, or none in production when it is not configured. */
export function webhookEncryptionKey(
  env: Pick<ApiEnv, "NODE_ENV" | "WEBHOOK_SECRET_ENCRYPTION_KEY">,
): Buffer | undefined {
  if (env.WEBHOOK_SECRET_ENCRYPTION_KEY) return Buffer.from(env.WEBHOOK_SECRET_ENCRYPTION_KEY, "base64");
  return env.NODE_ENV === "production" ? undefined : DEV_KEY;
}

/**
 * AES-256-GCM with a random 96-bit IV: `v1.<iv>.<tag>.<ciphertext>` in base64url. `context` is authenticated but not
 * stored, so a ciphertext copied to another row (another project) does not decrypt.
 */
export function encryptSecret(key: Buffer, plaintext: string, context: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(context));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [VERSION, iv, cipher.getAuthTag(), ciphertext]
    .map((part) => (typeof part === "string" ? part : part.toString("base64url")))
    .join(".");
}

/** Reverses `encryptSecret`; throws when the key, context or ciphertext doesn't match. */
export function decryptSecret(key: Buffer, payload: string, context: string): string {
  const [version, iv = "", tag = "", ciphertext = ""] = payload.split(".");
  if (version !== VERSION) throw new Error("Unknown secret format");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"), { authTagLength: 16 });
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]).toString("utf8");
}
