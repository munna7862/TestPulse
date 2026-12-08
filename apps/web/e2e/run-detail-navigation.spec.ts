import { expect, test } from "@playwright/test";

test("[SC-DASH-002] breadcrumbs on a shared run URL only link to existing pages", async ({ page }) => {
  await page.route("**/api/v1/orgs", (route) => route.fulfill({ json: { success: true, data: [] } }));
  await page.goto("/o/example/p/service/runs/12");
  const breadcrumb = page.getByRole("navigation", { name: "Breadcrumb" });
  await expect(breadcrumb.getByRole("link")).toHaveCount(2);
  await expect(breadcrumb.getByRole("link", { name: "Test Runs" })).toHaveAttribute("href", "/runs");
  await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText("Run #12");
  await breadcrumb.getByRole("link", { name: "Test Runs" }).click();
  await expect(page).toHaveURL(/\/runs$/);
  await expect(page.getByRole("heading", { name: "Test Runs" })).toBeVisible();
});
