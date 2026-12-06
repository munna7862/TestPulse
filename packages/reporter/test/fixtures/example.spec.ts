import { expect, test } from "@playwright/test";

test("first result", () => {
  expect(2 + 2).toBe(4);
});

test("passes on retry", () => {
  expect(test.info().retry).toBe(1);
});

test("waits for a result to stream", async () => {
  if (process.env.REPORTER_FIXTURE_WAIT_FOR_BATCH === "1") {
    await expect
      .poll(async () => (await fetch(`${process.env.TESTPULSE_API_URL}/probe`)).ok, { timeout: 7500 })
      .toBe(true);
  }
});
