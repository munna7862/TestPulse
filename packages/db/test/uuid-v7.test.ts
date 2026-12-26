import { describe, expect, it } from "vitest";
import { uuidv7 } from "../src/uuid-v7";

const VERSION_7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

describe("uuidv7", () => {
  it("is an RFC 9562 version 7 UUID that carries its millisecond timestamp", () => {
    const at = Date.UTC(2027, 0, 1, 1, 2, 3, 456);
    const id = uuidv7(at);
    expect(id).toMatch(VERSION_7);
    expect(Number.parseInt(id.replaceAll("-", "").slice(0, 12), 16)).toBe(at);
  });

  it("only ever increases, also within one millisecond and when the clock steps back", () => {
    const at = Date.UTC(2027, 0, 2);
    const ids = [...Array.from({ length: 5000 }, () => uuidv7(at)), uuidv7(at - 60_000), uuidv7(at + 1)];
    for (const id of ids) expect(id).toMatch(VERSION_7);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual(ids);
  });
});
