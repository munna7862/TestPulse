import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { proxy } from "./proxy";

describe("page indexing policy (partial SC-GTM-004)", () => {
  it.each([
    "/runs",
    "/settings/notifications",
    "/o/example/p/sample/runs/123",
    "/login",
    "/register",
    "/verify-email?token=synthetic",
    "/invitations/accept?token=synthetic",
    "/dev/ui",
    "/unknown",
  ])("adds noindex to %s without weakening security headers", (path) => {
    const response = proxy(new NextRequest("https://testpulse.example" + path));
    expect(response.headers.get("x-robots-tag")).toBe("noindex");
    expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(response.headers.get("strict-transport-security")).toBe("max-age=31536000");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it.each(["/", "/?campaign=example"])("keeps the public home %s indexable", (path) => {
    const response = proxy(new NextRequest("https://testpulse.example" + path));
    expect(response.headers.has("x-robots-tag")).toBe(false);
    expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  });
});
