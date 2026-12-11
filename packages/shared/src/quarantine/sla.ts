/** SLA markers fire at these fractions of the span from opening to the SLA due date (master plan §5, P06-S05). */
export const QUARANTINE_SLA_MARKERS = [
  { marker: "warnedAt", event: "quarantine.sla_warning", fraction: 0.8 },
  { marker: "escalatedAt", event: "quarantine.sla_escalated", fraction: 1 },
  { marker: "overdueFlaggedAt", event: "quarantine.overdue", fraction: 2 },
] as const;

export type QuarantineSlaMarker = (typeof QUARANTINE_SLA_MARKERS)[number]["marker"];
export type QuarantineSlaEvent = (typeof QUARANTINE_SLA_MARKERS)[number]["event"];

/** The instant each marker becomes due. Uses UTC epoch milliseconds, so time zones cannot shift it. */
export function quarantineSlaThresholds(openedAt: Date, slaDueAt: Date): Record<QuarantineSlaMarker, Date> {
  const start = openedAt.getTime();
  const span = Math.max(0, slaDueAt.getTime() - start);
  const at = (fraction: number) => new Date(start + Math.round(span * fraction));
  return { warnedAt: at(0.8), escalatedAt: at(1), overdueFlaggedAt: at(2) };
}
