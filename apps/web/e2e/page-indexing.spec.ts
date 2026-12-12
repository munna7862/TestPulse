import { expect, test } from "@playwright/test";

test("[SC-GTM-004] public home stays indexable and private page responses opt out (partial)", async ({
  request,
  page,
}) => {
  const homepage = await page.goto("/?campaign=synthetic");
  expect(homepage?.status()).toBe(200);
  expect(homepage?.headers()["x-robots-tag"]).toBeUndefined();
  await expect(page).toHaveTitle("TestPulse");
  await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", /Real-time test execution/);
  await expect(page.locator('meta[name="robots"][content*="noindex"]')).toHaveCount(0);

  for (const path of [
    "/runs",
    "/settings/notifications",
    "/o/example/p/sample/runs/123",
    "/login",
    "/register",
    "/verify-email?token=synthetic",
    "/dev/ui",
    "/not-a-real-page",
  ]) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.headers()["x-robots-tag"], path).toBe("noindex");
    expect(response.headers()["content-security-policy"], path).toContain("frame-ancestors 'none'");
    expect(response.status(), path).toBe(path === "/not-a-real-page" ? 404 : 200);
  }
});
