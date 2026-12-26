import { describe, expect, it } from "vitest";
import { uuidv7 } from "../src/uuid-v7";

describe("uuidv7", () => {
  it("is an RFC 9562 version 7 UUID that carries its millisecond timestamp", () => {
    const at = Date.UTC(2026, 11, 27, 1, 2, 3, 456);
    const id = uuidv7(at);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
    expect(Number.parseInt(id.replaceAll("-", "").slice(0, 12), 16)).toBe(at);
  });

  it("sorts by creation time and does not repeat", () => {
    const earlier = uuidv7(1_000);
    const later = uuidv7(2_000);
    expect(earlier < later).toBe(true);
    expect(new Set(Array.from({ length: 1000 }, () => uuidv7(5_000))).size).toBe(1000);
  });
});
