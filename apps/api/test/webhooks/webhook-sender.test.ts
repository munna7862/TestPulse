import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebhookUrlSchema } from "@testpulse/shared";
import { isBlockedWebhookHost } from "../../src/modules/webhooks/webhook-url";
import { isPublicAddress, sendWebhook } from "../../src/modules/webhooks/webhook-sender";
import { signWebhookPayload, verifyWebhookSignature } from "../../src/modules/webhooks/webhook-signature";

let server: Server;
let ca: string;
let base: string;
const received: { headers: Record<string, unknown>; body: string }[] = [];
const loopback = (address: string) => address === "127.0.0.1" || address === "::1";

beforeAll(async () => {
  // A throwaway self-signed certificate for "localhost", made per run so no key is ever committed.
  const dir = mkdtempSync(join(tmpdir(), "tp-webhook-tls-"));
  execFileSync(
    "openssl",
    [
      ...["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost"],
      ...["-addext", "subjectAltName=DNS:localhost", "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem")],
    ],
    { stdio: "ignore" },
  );
  ca = readFileSync(join(dir, "cert.pem"), "utf8");
  const key = readFileSync(join(dir, "key.pem"), "utf8");
  rmSync(dir, { recursive: true, force: true });
  server = createServer({ cert: ca, key }, (request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => (body += chunk.toString()));
    request.on("end", () => {
      received.push({ headers: request.headers, body });
      if (request.url === "/redirect") response.writeHead(302, { location: "https://localhost/elsewhere" }).end();
      else if (request.url === "/redirect-private")
        response.writeHead(307, { location: "https://10.0.0.1/latest/meta-data" }).end();
      else if (request.url === "/error") response.writeHead(500).end("boom");
      else if (request.url === "/slow") setTimeout(() => response.writeHead(200).end(), 2_000);
      else if (request.url === "/large") response.writeHead(200).end("x".repeat(100_000));
      else response.writeHead(204).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `https://localhost:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("webhook network guard", () => {
  it("[SC-WH-005] treats private, loopback, link-local, metadata and mapped addresses as unreachable", () => {
    for (const address of [
      "127.0.0.1",
      "10.1.2.3",
      "172.20.0.1",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "::1",
      "::",
      "fe80::1",
      "fd00::1",
      "::ffff:127.0.0.1",
      "::ffff:10.0.0.1",
      "not-an-ip",
    ]) {
      expect(isPublicAddress(address), address).toBe(false);
    }
    for (const address of ["93.184.216.34", "8.8.8.8", "2606:4700:4700::1111", "::ffff:8.8.8.8"]) {
      expect(isPublicAddress(address), address).toBe(true);
    }
  });

  it("[SC-WH-005] refuses a host that resolves to a loopback address at connect time", async () => {
    const result = await sendWebhook({ url: `${base}/ok`, body: "{}", headers: {} }, { ca });
    expect(result).toMatchObject({ ok: false, error: "localhost resolves to an address that webhooks cannot reach" });
    expect(received.some((entry) => entry.body === "{}")).toBe(false);
  });

  it("[SC-WH-005] refuses plain HTTP and does not follow redirects", async () => {
    expect(await sendWebhook({ url: "http://hooks.example.com/", body: "{}", headers: {} })).toMatchObject({
      ok: false,
      error: "Only HTTPS URLs can receive webhooks",
    });
    const redirected = await sendWebhook(
      { url: `${base}/redirect`, body: "{}", headers: {} },
      { ca, isAllowedAddress: loopback },
    );
    expect(redirected).toMatchObject({ ok: false, status: 302, error: "Redirects are not followed" });
  });
});

describe("webhook SSRF protection", () => {
  it("[SC-SEC-009] refuses loopback, private, metadata and IPv6 loopback targets when the URL is saved", () => {
    for (const url of [
      "https://127.0.0.1/hook",
      "https://10.0.0.1/hook",
      "https://169.254.169.254/latest/meta-data",
      "https://[::1]/hook",
    ]) {
      expect(WebhookUrlSchema.safeParse(url).success, url).toBe(false);
    }
    for (const url of ["https://localhost/hook", "https://metadata.google.internal/", "https://intranet/hook"]) {
      expect(isBlockedWebhookHost(url), url).toBe(true);
    }
    for (const address of ["127.0.0.1", "10.255.0.9", "169.254.169.254", "::1"]) {
      expect(isPublicAddress(address), address).toBe(false);
    }
  });

  it("[SC-SEC-009] checks the resolved address on every connection, so a rebinding host is refused", async () => {
    // The name first resolves to an address the test treats as public; afterwards it resolves to an internal one.
    let rebound = false;
    const rebinding = (address: string) => !rebound && loopback(address);
    const before = received.length;
    const first = await sendWebhook(
      { url: `${base}/ok`, body: '{"n":1}', headers: {} },
      { ca, isAllowedAddress: rebinding },
    );
    expect(first).toMatchObject({ ok: true, status: 204 });
    rebound = true;
    const second = await sendWebhook(
      { url: `${base}/ok`, body: '{"n":2}', headers: {} },
      { ca, isAllowedAddress: rebinding },
    );
    expect(second).toMatchObject({ ok: false, error: "localhost resolves to an address that webhooks cannot reach" });
    expect(received.slice(before).map((entry) => entry.body)).toEqual(['{"n":1}']);
  });

  it("[SC-SEC-009] does not follow a redirect to a private address", async () => {
    const before = received.length;
    const result = await sendWebhook(
      { url: `${base}/redirect-private`, body: "{}", headers: {} },
      { ca, isAllowedAddress: loopback },
    );
    expect(result).toMatchObject({ ok: false, status: 307, error: "Redirects are not followed" });
    expect(received.length - before).toBe(1);
  });
});

describe("webhook sending", () => {
  it("posts JSON with the given headers and treats any 2xx as delivered", async () => {
    const body = JSON.stringify({ id: "e1", type: "webhook.test" });
    const result = await sendWebhook(
      { url: `${base}/ok`, body, headers: { "x-testpulse-event": "webhook.test" } },
      { ca, isAllowedAddress: loopback },
    );
    expect(result).toMatchObject({ ok: true, status: 204 });
    const last = received.at(-1);
    expect(last?.body).toBe(body);
    expect(last?.headers).toMatchObject({ "content-type": "application/json", "x-testpulse-event": "webhook.test" });
  });

  it("reports error statuses, slow endpoints and stops reading large responses", async () => {
    const options = { ca, isAllowedAddress: loopback };
    expect(await sendWebhook({ url: `${base}/error`, body: "{}", headers: {} }, options)).toMatchObject({
      ok: false,
      status: 500,
      error: "The endpoint answered 500",
    });
    expect(
      await sendWebhook({ url: `${base}/slow`, body: "{}", headers: {} }, { ...options, timeoutMs: 200 }),
    ).toMatchObject({ ok: false, error: "No response within 0.2 seconds" });
    expect(
      await sendWebhook({ url: `${base}/large`, body: "{}", headers: {} }, { ...options, maxResponseBytes: 1_024 }),
    ).toMatchObject({ ok: true, status: 200 });
  });
});

describe("webhook signatures", () => {
  it("[SC-WH-002] signs timestamp.body and verifies only the same secret, body and a recent timestamp", () => {
    const secret = "whsec_test";
    const body = '{"id":"e1"}';
    const signature = signWebhookPayload(secret, 1_700_000_000, body);
    expect(signature).toMatch(/^v1=[0-9a-f]{64}$/);
    const header = { signature, timestamp: "1700000000" };
    expect(verifyWebhookSignature(secret, header, body, 1_700_000_100)).toBe(true);
    expect(verifyWebhookSignature("whsec_other", header, body, 1_700_000_100)).toBe(false);
    expect(verifyWebhookSignature(secret, header, '{"id":"e2"}', 1_700_000_100)).toBe(false);
    expect(verifyWebhookSignature(secret, header, body, 1_700_001_000)).toBe(false);
    expect(verifyWebhookSignature(secret, { signature, timestamp: "soon" }, body, 1_700_000_100)).toBe(false);
  });
});
