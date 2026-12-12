import { expect, test } from "@playwright/test";

test("[SC-GTM-004] public discovery emits only the configured canonical home (partial)", async ({
  page,
  request,
  baseURL,
}) => {
  const canonical = new URL("/", baseURL).href;
  const sitemap = await request.get("/sitemap.xml");
  expect(sitemap.status()).toBe(200);
  expect(sitemap.headers()["content-type"]).toContain("xml");
  const xml = await sitemap.text();
  expect(Array.from(xml.matchAll(/<loc>([^<]+)<\/loc>/g), (match) => match[1])).toEqual([canonical]);

  const robots = await request.get("/robots.txt");
  expect(robots.status()).toBe(200);
  expect(robots.headers()["content-type"]).toContain("text/plain");
  const rules = await robots.text();
  expect(rules).toContain("User-Agent: *");
  expect(rules).toContain("Allow: /");
  expect(rules).toContain("Disallow: /api/");
  expect(rules).toContain("Sitemap: " + new URL("sitemap.xml", canonical).href);
  expect(rules).not.toMatch(/Disallow: \/(?:runs|settings|login|o\/)/);

  await page.goto("/?campaign=synthetic");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", canonical);
  await expect(page.locator('meta[property="og:url"]')).toHaveAttribute("content", canonical);
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content", "TestPulse");
  const privatePage = await page.goto("/login");
  expect(privatePage?.headers()["x-robots-tag"]).toBe("noindex");
  await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
});
