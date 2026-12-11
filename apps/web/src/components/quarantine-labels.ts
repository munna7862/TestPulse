import type { QuarantineStatus } from "@testpulse/shared";

export const quarantineStatusLabels: Record<QuarantineStatus, string> = {
  ACTIVE: "Active",
  INVESTIGATING: "Investigating",
  RESOLVED: "Resolved",
  DISMISSED: "Dismissed",
};
