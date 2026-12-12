import { existsSync } from "node:fs";
import { expect, test } from "@playwright/test";

test("example success", () => {
  expect(2 + 2).toBe(4);
});

test("example failure", async () => {
  const gate = process.env.REPORTER_FIXTURE_GATE;
  if (!gate) throw new Error("The browser must control the fixture gate");
  // Keep the run alive until the browser sees the first result stream in.
  await expect.poll(() => existsSync(gate), { timeout: 20_000 }).toBe(true);
  if (process.env.REPORTER_FIXTURE_RECOVER !== "1") {
    throw new Error("Intentional failure from the reporter journey");
  }
});
