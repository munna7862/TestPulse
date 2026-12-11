const blockedSuffixes = [".localhost", ".local", ".localdomain", ".internal", ".home.arpa"];

/**
 * Refuses host names that only resolve inside a network. The shared schema already requires HTTPS, a domain name (no IP
 * literal) and no credentials; delivery checks the resolved addresses again at connect time (P07-S05 task 4).
 */
export function isBlockedWebhookHost(url: string): boolean {
  const host = new URL(url).hostname.toLowerCase().replace(/\.$/, "");
  return host === "localhost" || !host.includes(".") || blockedSuffixes.some((suffix) => host.endsWith(suffix));
}
