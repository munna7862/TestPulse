import { describe, expect, it } from "vitest";
import { QUARANTINE_SLA_MARKERS, quarantineSlaThresholds } from "./sla";

describe("quarantine SLA thresholds", () => {
  it("[SC-QUA-009] places the warning, escalation and overdue markers at 80%, 100% and 200% of the SLA", () => {
    const opened = new Date("2026-12-01T00:00:00Z");
    const due = new Date("2026-12-15T00:00:00Z");
    expect(quarantineSlaThresholds(opened, due)).toEqual({
      warnedAt: new Date("2026-12-12T04:48:00Z"),
      escalatedAt: due,
      overdueFlaggedAt: new Date("2026-12-29T00:00:00Z"),
    });
    expect(QUARANTINE_SLA_MARKERS.map(({ event }) => event)).toEqual([
      "quarantine.sla_warning",
      "quarantine.sla_escalated",
      "quarantine.overdue",
    ]);
  });

  it("[SC-QUA-011] keeps markers in order and never before opening, even for a due date in the past", () => {
    const opened = new Date("2026-12-10T12:00:00Z");
    const backwards = quarantineSlaThresholds(opened, new Date("2026-12-01T00:00:00Z"));
    expect(backwards).toEqual({ warnedAt: opened, escalatedAt: opened, overdueFlaggedAt: opened });
    const odd = quarantineSlaThresholds(opened, new Date(opened.getTime() + 7));
    expect(odd.warnedAt.getTime()).toBeLessThanOrEqual(odd.escalatedAt.getTime());
    expect(odd.escalatedAt.getTime()).toBeLessThanOrEqual(odd.overdueFlaggedAt.getTime());
  });
});
