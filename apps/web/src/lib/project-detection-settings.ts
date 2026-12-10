import { type Project, type UpdateProjectBody, UpdateProjectBodySchema } from "@testpulse/shared";
import type { ValidationResult } from "./workspace";

type DetectionSettings = Pick<Project, "flakyWindow" | "flakyThreshold" | "trackedBranches">;
type DetectionUpdate = Pick<UpdateProjectBody, keyof DetectionSettings>;
type DetectionFields = { window: string; threshold: string; branches: string };

export function validateDetectionUpdate(
  fields: DetectionFields,
  current: DetectionSettings,
): ValidationResult<DetectionUpdate> {
  const flakyWindow = Number(fields.window);
  const flakyThreshold = Number(fields.threshold);
  const trackedBranches = fields.branches
    .split(/\r?\n/u)
    .map((branch) => branch.trim())
    .filter(Boolean);
  const changes: DetectionUpdate = {
    ...(flakyWindow === current.flakyWindow ? {} : { flakyWindow }),
    ...(flakyThreshold === current.flakyThreshold ? {} : { flakyThreshold }),
    ...(trackedBranches.join("\n") === current.trackedBranches.join("\n") ? {} : { trackedBranches }),
  };
  if (Object.keys(changes).length === 0) return { ok: true, data: changes };
  const parsed = UpdateProjectBodySchema.safeParse({ flakyWindow, flakyThreshold, trackedBranches });
  if (parsed.success) return { ok: true, data: changes };
  const issue = parsed.error.issues[0];
  const label =
    issue?.path[0] === "flakyWindow"
      ? "Detection window"
      : issue?.path[0] === "flakyThreshold"
        ? "Transition threshold"
        : "Tracked branches";
  return { ok: false, error: `${label}: ${issue?.message ?? "Check these settings."}` };
}
