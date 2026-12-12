import { afterEach, describe, expect, it, vi } from "vitest";
import { publicHomeUrl } from "./public-discovery";
import robots from "../app/robots";
import sitemap from "../app/sitemap";

afterEach(() => vi.unstubAllEnvs());

describe("public search discovery", () => {
  it.each([
    ["https://testpulse.example", "https://testpulse.example/"],
    ["https://testpulse.example/", "https://testpulse.example/"],
    ["http://localhost:3000", "http://localhost:3000/"],
  ])("uses the exact configured origin %s", (input, expected) => {
    expect(publicHomeUrl(input)).toBe(expected);
  });

  it.each([
    undefined,
    "",
    "not-a-url",
    "//testpulse.example",
    "ftp://testpulse.example",
    "https://user:password@testpulse.example",
    "https://testpulse.example/private",
    "https://testpulse.example/?token=synthetic",
    "https://testpulse.example/#fragment",
  ])("rejects non-origin config %s", (value) => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", value);
    expect(publicHomeUrl()).toBeUndefined();
    expect(sitemap()).toEqual([]);
    expect(robots()).not.toHaveProperty("sitemap");
  });

  it("publishes only the configured public home, allowing crawlers to see noindex", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://testpulse.example");
    expect(sitemap()).toEqual([{ url: "https://testpulse.example/" }]);
    expect(robots()).toEqual({
      rules: { userAgent: "*", allow: "/", disallow: "/api/" },
      sitemap: "https://testpulse.example/sitemap.xml",
    });
  });
});
