import { defaultRangeExtractor } from "@tanstack/react-virtual";

export function resultWindow(range: Parameters<typeof defaultRangeExtractor>[0], focused: number) {
  const indices = new Set(defaultRangeExtractor(range));
  if (focused >= 0 && focused < range.count) {
    // Preserve natural Tab order even when a refresh moves focus outside the viewport.
    for (let i = Math.max(0, focused - 1); i <= Math.min(range.count - 1, focused + 1); i++) indices.add(i);
  }
  return [...indices].sort((a, b) => a - b);
}
