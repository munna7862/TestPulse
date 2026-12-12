import { describe, expect, it } from "vitest";

let attempts = 0;

describe("checkout", () => {
  it("passes", () => {
    expect(1 + 1).toBe(2);
  });

  it("passes on retry", () => {
    attempts += 1;
    expect(attempts).toBe(2);
  });

  it("fails", () => {
    expect("Bearer abc").toBe("ok");
  });

  it.skip("is skipped", () => {
    expect(true).toBe(true);
  });
});
