import crypto from "node:crypto";
import { expect, it } from "vitest";
import { loadApiEnv } from "../../src/env";
import { decryptSecret, encryptSecret, webhookEncryptionKey } from "../../src/lib/secret-box";

it("[SC-WH-001] encrypts with a fresh IV and decrypts only with the same key and context", () => {
  const key = crypto.randomBytes(32);
  const first = encryptSecret(key, "signing value", "webhook:p1");
  const second = encryptSecret(key, "signing value", "webhook:p1");
  expect(first).not.toBe(second);
  expect(first).toMatch(/^v1\./);
  expect(decryptSecret(key, first, "webhook:p1")).toBe("signing value");
  expect(() => decryptSecret(key, first, "webhook:p2")).toThrow();
  expect(() => decryptSecret(crypto.randomBytes(32), first, "webhook:p1")).toThrow();
  const [version, iv, tag = "", body] = first.split(".");
  expect(() => decryptSecret(key, [version, iv, tag.slice(0, 8), body].join("."), "webhook:p1")).toThrow();
  expect(() => decryptSecret(key, first.replace(/^v1/, "v9"), "webhook:p1")).toThrow("Unknown secret format");
});

it("[SC-WH-001] reads the key from the environment and has no fallback in production", () => {
  const key = crypto.randomBytes(32).toString("base64");
  expect(webhookEncryptionKey({ NODE_ENV: "production", WEBHOOK_SECRET_ENCRYPTION_KEY: key })?.toString("base64")).toBe(
    key,
  );
  expect(webhookEncryptionKey({ NODE_ENV: "production", WEBHOOK_SECRET_ENCRYPTION_KEY: undefined })).toBeUndefined();
  expect(webhookEncryptionKey({ NODE_ENV: "development", WEBHOOK_SECRET_ENCRYPTION_KEY: undefined })).toHaveLength(32);
  expect(() => loadApiEnv({ WEBHOOK_SECRET_ENCRYPTION_KEY: crypto.randomBytes(16).toString("base64") })).toThrow(
    /WEBHOOK_SECRET_ENCRYPTION_KEY must be 32 bytes/,
  );
});
