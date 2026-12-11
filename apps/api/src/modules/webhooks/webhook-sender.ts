import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { request } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";

/** Addresses a webhook must never reach: private, loopback, link-local, metadata, shared, documentation and multicast. */
const blocked = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blocked.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const) {
  blocked.addSubnet(network, prefix, "ipv6");
}

/** True when the address is public; IPv4-mapped IPv6 addresses are judged as the IPv4 address they carry. */
export function isPublicAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  if (mapped) return isPublicAddress(mapped);
  const family = isIP(address);
  if (family === 0) return false;
  if (family === 6 && /^::ffff:/i.test(address)) return false;
  return !blocked.check(address, family === 4 ? "ipv4" : "ipv6");
}

export class WebhookAddressError extends Error {
  constructor(host: string) {
    super(`${host} resolves to an address that webhooks cannot reach`);
    this.name = "WebhookAddressError";
  }
}

/**
 * DNS lookup for the connection itself: every resolved address must be public, so a name that later re-resolves to an
 * internal address (DNS rebinding) is refused at connect time, not only when the URL was saved.
 */
export function guardedLookup(isAllowed: (address: string) => boolean = isPublicAddress): LookupFunction {
  return (hostname, options, callback) => {
    dnsLookup(hostname, { ...options, all: true }, (error, addresses: LookupAddress[]) => {
      if (error) return callback(error, "", 0);
      const [first] = addresses;
      if (!first || addresses.some(({ address }) => !isAllowed(address))) {
        return callback(Object.assign(new WebhookAddressError(hostname), { code: "EWEBHOOKADDR" }), "", 0);
      }
      if (options.all) return callback(null, addresses);
      callback(null, first.address, first.family);
    });
  };
}

export interface WebhookRequest {
  url: string;
  body: string;
  headers: Record<string, string>;
}

export type WebhookResponse =
  { ok: true; status: number; latencyMs: number } | { ok: false; status?: number; latencyMs: number; error: string };

export interface WebhookSenderOptions {
  timeoutMs?: number;
  /** Bytes of the response body read before the connection is closed. */
  maxResponseBytes?: number;
  /** Tests trust their own certificate authority; production uses the system store. */
  ca?: string;
  isAllowedAddress?: (address: string) => boolean;
  now?: () => number;
}

/**
 * Sends one signed POST over HTTPS. Redirects are not followed, the whole exchange has a 10 second limit, and only a
 * small part of the response is read. Any 2xx counts as delivered.
 */
export function sendWebhook(req: WebhookRequest, options: WebhookSenderOptions = {}): Promise<WebhookResponse> {
  const {
    timeoutMs = 10_000,
    maxResponseBytes = 16_384,
    ca,
    isAllowedAddress,
    now = () => performance.now(),
  } = options;
  const started = now();
  const elapsed = () => Math.round(now() - started);
  const url = new URL(req.url);
  if (url.protocol !== "https:") {
    return Promise.resolve({ ok: false, latencyMs: 0, error: "Only HTTPS URLs can receive webhooks" });
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: WebhookResponse) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const outgoing = request(
      url,
      {
        method: "POST",
        headers: { ...req.headers, "content-type": "application/json", "content-length": Buffer.byteLength(req.body) },
        lookup: guardedLookup(isAllowedAddress),
        agent: false,
        ...(ca ? { ca } : {}),
      },
      (response) => {
        const status = response.statusCode ?? 0;
        let read = 0;
        const done = () => {
          const latencyMs = elapsed();
          if (status >= 200 && status < 300) finish({ ok: true, status, latencyMs });
          else if (status >= 300 && status < 400)
            finish({ ok: false, status, latencyMs, error: "Redirects are not followed" });
          else finish({ ok: false, status, latencyMs, error: `The endpoint answered ${status}` });
          response.destroy();
        };
        response.on("data", (chunk: Buffer) => {
          read += chunk.length;
          if (read >= maxResponseBytes) done();
        });
        response.on("end", done);
        response.on("error", done);
      },
    );
    const timer = setTimeout(() => {
      finish({ ok: false, latencyMs: elapsed(), error: `No response within ${timeoutMs / 1000} seconds` });
      outgoing.destroy();
    }, timeoutMs);
    outgoing.on("error", (error: NodeJS.ErrnoException) => {
      const reason = error.code === "EWEBHOOKADDR" ? error.message : `Request failed (${error.code ?? error.name})`;
      finish({ ok: false, latencyMs: elapsed(), error: reason });
    });
    outgoing.end(req.body);
  });
}
