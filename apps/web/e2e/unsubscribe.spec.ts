import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// Shaped like a real link; the API is mocked, so the signature part is just a placeholder.
const LINK_VALUE = ["v1", "019b0000-0000-7000-8000-000000000001", "quarantine", "signature"].join(".");

async function waitForTransitions(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined)),
    );
  });
}

async function expectNoAxeViolations(page: Page): Promise<void> {
  await waitForTransitions(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await expect(page.locator("html")).toHaveClass(/dark/);
  await waitForTransitions(page);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  await waitForTransitions(page);
}

test("[SC-NOT-018] checks the link on open and unsubscribes only after the button is pressed", async ({ page }) => {
  const calls: string[] = [];
  let failNextPost = true;
  await page.route("**/api/v1/unsubscribe?**", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    calls.push(`${request.method()} ${url.searchParams.get("token")}`);
    if (request.method() === "POST" && failNextPost) {
      failNextPost = false;
      return route.fulfill({
        status: 503,
        json: { success: false, error: { code: "SERVICE_UNAVAILABLE", message: "Try again" } },
      });
    }
    return route.fulfill({
      json: { success: true, data: { category: "quarantine", unsubscribed: request.method() === "POST" } },
    });
  });

  await page.goto(`/unsubscribe?token=${LINK_VALUE}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Stop email about quarantine updates?");
  expect(calls).toEqual([`GET ${LINK_VALUE}`]);
  await expectNoAxeViolations(page);

  await page.getByRole("button", { name: "Unsubscribe" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(
    "We couldn’t unsubscribe you just now. Please try again.",
  );
  await page.getByRole("button", { name: "Unsubscribe" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("You’re unsubscribed");
  expect(calls).toEqual([`GET ${LINK_VALUE}`, `POST ${LINK_VALUE}`, `POST ${LINK_VALUE}`]);
  await expectNoAxeViolations(page);
});

test("[SC-NOT-018] explains a missing or rejected link without offering to unsubscribe", async ({ page }) => {
  await page.route("**/api/v1/unsubscribe?**", (route) =>
    route.fulfill({
      status: 400,
      json: { success: false, error: { code: "BAD_REQUEST", message: "This unsubscribe link is not valid." } },
    }),
  );

  await page.goto("/unsubscribe");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("This link doesn’t work");
  await expect(page.getByRole("button", { name: "Unsubscribe" })).toHaveCount(0);

  await page.goto("/unsubscribe?token=v1.forged");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("This link doesn’t work");
  await expect(page.getByRole("link", { name: "Go to sign in" })).toBeVisible();
  await expectNoAxeViolations(page);
});
