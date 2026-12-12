import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("[SC-UX-004] an unknown address shows a 404 page with a way back, in both themes", async ({ page }) => {
  // The buttons fade their colours when the theme changes. With reduce motion on, the fade finishes at once, so the
  // contrast check below reads the settled dark colours instead of a frame halfway between the two themes.
  await page.emulateMedia({ reducedMotion: "reduce" });
  const response = await page.goto("/this-page-does-not-exist");
  expect(response?.status()).toBe(404);
  await expect(page).toHaveTitle(/Page not found/u);
  await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Go to test runs" })).toHaveAttribute("href", "/runs");
  await expect(page.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await expect(page.locator("html")).toHaveClass(/dark/u);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});
