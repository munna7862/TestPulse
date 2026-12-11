import { z } from "zod";

export const QuarantineStatusSchema = z.enum(["ACTIVE", "INVESTIGATING", "RESOLVED", "DISMISSED"]);
export type QuarantineStatus = z.infer<typeof QuarantineStatusSchema>;

const allowedTargets: Record<QuarantineStatus, readonly QuarantineStatus[]> = {
  ACTIVE: ["INVESTIGATING", "RESOLVED", "DISMISSED"],
  INVESTIGATING: ["RESOLVED", "DISMISSED"],
  RESOLVED: [],
  DISMISSED: [],
};

type TransitionRejection =
  | "INVALID_QUARANTINE_TRANSITION"
  | "QUARANTINE_REASON_REQUIRED"
  | "QUARANTINE_CLOSING_NOTE_REQUIRED"
  | "QUARANTINE_DISMISSAL_REASON_REQUIRED";

type QuarantineDecision =
  | { ok: true; transition: { fromStatus: QuarantineStatus | null; toStatus: QuarantineStatus; note: string | null } }
  | { ok: false; code: TransitionRejection };

/** Null denotes creating a new record, never reopening an existing one. */
export function decideQuarantineTransition(
  fromStatus: QuarantineStatus | null,
  toStatus: QuarantineStatus,
  text?: string | null,
): QuarantineDecision {
  const allowed = fromStatus === null ? toStatus === "ACTIVE" : allowedTargets[fromStatus].includes(toStatus);
  if (!allowed) return { ok: false, code: "INVALID_QUARANTINE_TRANSITION" };

  const note = text?.trim() || null;
  if (!note) {
    if (toStatus === "ACTIVE") return { ok: false, code: "QUARANTINE_REASON_REQUIRED" };
    if (toStatus === "RESOLVED") return { ok: false, code: "QUARANTINE_CLOSING_NOTE_REQUIRED" };
    if (toStatus === "DISMISSED") return { ok: false, code: "QUARANTINE_DISMISSAL_REASON_REQUIRED" };
  }
  return { ok: true, transition: { fromStatus, toStatus, note } };
}
