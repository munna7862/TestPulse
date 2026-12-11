import { describe, expect, it } from "vitest";

import { decideQuarantineTransition, QuarantineStatusSchema } from "../index";

const states = ["ACTIVE", "INVESTIGATING", "RESOLVED", "DISMISSED"] as const;
const allowed = [
  [null, "ACTIVE"],
  ["ACTIVE", "INVESTIGATING"],
  ["ACTIVE", "RESOLVED"],
  ["ACTIVE", "DISMISSED"],
  ["INVESTIGATING", "RESOLVED"],
  ["INVESTIGATING", "DISMISSED"],
] as const;
const rejected = [null, ...states].flatMap((from) =>
  states.filter((to) => !allowed.some(([a, b]) => a === from && b === to)).map((to) => ({ from, to })),
);

describe("quarantine transition rules", () => {
  it("[SC-QUA-004] recognizes only the four lifecycle states", () => {
    expect(QuarantineStatusSchema.options).toEqual(states);
    expect(QuarantineStatusSchema.safeParse("ESCALATED").success).toBe(false);
  });

  it.each(allowed)("[SC-QUA-004] accepts %s → %s with normalized text", (from, to) => {
    expect(decideQuarantineTransition(from, to, "  Observed in CI  ")).toEqual({
      ok: true,
      transition: { fromStatus: from, toStatus: to, note: "Observed in CI" },
    });
  });

  it("[SC-QUA-004] permits starting investigation without a note", () => {
    expect(decideQuarantineTransition("ACTIVE", "INVESTIGATING", "  ")).toEqual({
      ok: true,
      transition: { fromStatus: "ACTIVE", toStatus: "INVESTIGATING", note: null },
    });
  });

  it.each(rejected)("[SC-QUA-005] rejects $from → $to without a transition", ({ from, to }) => {
    expect(decideQuarantineTransition(from, to, "Observed in CI")).toEqual({
      ok: false,
      code: "INVALID_QUARANTINE_TRANSITION",
    });
  });

  it.each([
    { from: null, to: "ACTIVE", code: "QUARANTINE_REASON_REQUIRED" },
    { from: "ACTIVE", to: "RESOLVED", code: "QUARANTINE_CLOSING_NOTE_REQUIRED" },
    { from: "INVESTIGATING", to: "RESOLVED", code: "QUARANTINE_CLOSING_NOTE_REQUIRED" },
    { from: "ACTIVE", to: "DISMISSED", code: "QUARANTINE_DISMISSAL_REASON_REQUIRED" },
    { from: "INVESTIGATING", to: "DISMISSED", code: "QUARANTINE_DISMISSAL_REASON_REQUIRED" },
  ] as const)("[SC-QUA-005] requires nonblank text for $from → $to", ({ from, to, code }) => {
    for (const note of [undefined, null, "", " \n\t "]) {
      expect(decideQuarantineTransition(from, to, note)).toEqual({ ok: false, code });
    }
  });
});
