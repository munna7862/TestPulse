import { expect, test, type Page } from "@playwright/test";

/** Adds a pulsing element like the app's skeletons and status dots, and reads its animation timing. */
async function pulseTiming(page: Page) {
  return page.evaluate(() => {
    const element = document.createElement("div");
    element.className = "animate-pulse";
    document.body.append(element);
    const style = getComputedStyle(element);
    const timing = { name: style.animationName, duration: style.animationDuration };
    element.remove();
    return timing;
  });
}

const seconds = (duration: string) => Number.parseFloat(duration) / (duration.endsWith("ms") ? 1000 : 1);

test("[SC-UX-007] reduced motion stops pulsing and transitions, and leaves them on otherwise", async ({ page }) => {
  const enter = () => page.getByRole("link", { name: "Enter App Shell" });

  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");
  const moving = await pulseTiming(page);
  expect(moving.name).toBe("pulse");
  expect(seconds(moving.duration)).toBeGreaterThanOrEqual(1);
  expect(seconds(await enter().evaluate((link) => getComputedStyle(link).transitionDuration))).toBeGreaterThan(0.05);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  const still = await pulseTiming(page);
  expect(seconds(still.duration)).toBeLessThanOrEqual(0.001);
  expect(seconds(await enter().evaluate((link) => getComputedStyle(link).transitionDuration))).toBeLessThanOrEqual(
    0.001,
  );
  await expect(page.locator("h1")).toHaveText("TestPulse");
});
