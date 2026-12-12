import { expect, test } from "@playwright/test";

test("passes", () => {
  expect(1).toBe(1);
});

test("known quarantined failure", () => {
  expect(1).toBe(2);
});

test("new failure only when asked", () => {
  expect(process.env.REPORTER_FIXTURE_NEW_FAILURE === "1").toBe(false);
});
