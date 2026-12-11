import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * `X-TestPulse-Signature` value: `v1=` and the hex HMAC-SHA256 of `<timestamp>.<body>` keyed with the whole
 * `whsec_` secret. Consumers recompute it and compare in constant time (docs/integrations/webhooks.md).
 */
export function signWebhookPayload(secret: string, timestamp: number, body: string): string {
  return `v1=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;
}

/** Reference check used by tests and the docs snippet: signature matches and the timestamp is recent. */
export function verifyWebhookSignature(
  secret: string,
  header: { signature: string; timestamp: string },
  body: string,
  nowSeconds: number,
  toleranceSeconds = 300,
): boolean {
  const timestamp = Number(header.timestamp);
  if (!Number.isInteger(timestamp) || Math.abs(nowSeconds - timestamp) > toleranceSeconds) return false;
  const expected = Buffer.from(signWebhookPayload(secret, timestamp, body));
  const actual = Buffer.from(header.signature);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
