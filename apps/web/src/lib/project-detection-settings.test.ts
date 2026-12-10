import { describe, expect, it } from "vitest";
import { validateDetectionUpdate } from "./project-detection-settings";

const defaults = { flakyWindow: 10, flakyThreshold: 3, trackedBranches: ["main"] };
const fields = { window: "10", threshold: "3", branches: "main" };

describe("project detection settings form", () => {
  it("sends only changed fields and keeps branch spelling and case", () => {
    expect(validateDetectionUpdate(fields, defaults)).toEqual({ ok: true, data: {} });
    expect(
      validateDetectionUpdate({ ...fields, branches: "release/v1\r\nRelease/v1\r\nwith,comma\n" }, defaults),
    ).toEqual({ ok: true, data: { trackedBranches: ["release/v1", "Release/v1", "with,comma"] } });
    expect(validateDetectionUpdate({ ...fields, branches: " \r\n " }, defaults)).toEqual({
      ok: true,
      data: { trackedBranches: [] },
    });
  });

  it("checks a changed threshold or window against the unchanged value", () => {
    const invalid = validateDetectionUpdate({ ...fields, threshold: "5", window: "5" }, defaults);
    expect(invalid.ok ? "" : invalid.error).toContain("Flaky threshold must be less");
    expect(
      validateDetectionUpdate(
        { ...fields, window: "5", threshold: "5" },
        {
          ...defaults,
          flakyWindow: 7,
          flakyThreshold: 5,
        },
      ),
    ).toMatchObject({ ok: false });
  });

  it("rejects blank and fractional values, duplicate branches and invalid names", () => {
    for (const patch of [
      { window: "" },
      { window: "5.25" },
      { branches: "main\nmain" },
      { branches: "release name" },
    ]) {
      expect(validateDetectionUpdate({ ...fields, ...patch }, defaults)).toMatchObject({ ok: false });
    }
  });
});
