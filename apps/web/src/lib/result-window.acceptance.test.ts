import { expect, it } from "vitest";
import { resultWindow } from "./result-window";

it("[SC-DASH-002] bounds a 10,000-result window and retains keyboard neighbors after a live reorder", () => {
  const range = { startIndex: 200, endIndex: 210, overscan: 3, count: 10000 };
  expect(resultWindow(range, 9500)).toEqual([...Array.from({ length: 17 }, (_, i) => 197 + i), 9499, 9500, 9501]);
  expect(resultWindow(range, 0).slice(0, 3)).toEqual([0, 1, 197]);
  expect(resultWindow(range, 9999).slice(-2)).toEqual([9998, 9999]);
  expect(resultWindow(range, -1)).toHaveLength(17);
  expect(resultWindow(range, 205)).toHaveLength(17);
});
