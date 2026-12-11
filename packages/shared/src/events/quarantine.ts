import { z } from "zod";
import { OrgIdSchema } from "../api/orgs";
import { ProjectIdSchema } from "../api/projects";
import { QuarantineStatusSchema } from "../quarantine/transition";

export const QuarantineChangedEventSchema = z.strictObject({
  eventId: z.ulid(),
  type: z.literal("quarantine:changed"),
  version: z.literal(1),
  occurredAt: z.iso.datetime(),
  orgId: OrgIdSchema,
  projectId: ProjectIdSchema,
  payload: z.strictObject({
    quarantineId: z.uuid(),
    testCaseId: z.uuid(),
    status: QuarantineStatusSchema,
    assigneeId: z.uuid().optional(),
    markers: z
      .strictObject({
        warnedAt: z.iso.datetime().optional(),
        escalatedAt: z.iso.datetime().optional(),
        overdueFlaggedAt: z.iso.datetime().optional(),
      })
      .optional(),
  }),
});

export type QuarantineChangedEvent = z.infer<typeof QuarantineChangedEventSchema>;
export type QuarantineChangeInput = Pick<QuarantineChangedEvent, "orgId" | "projectId" | "occurredAt" | "payload">;

/** PostgreSQL audit UUID is the stable identity; the worker resolves details in this scope. */
export const QuarantineLifecycleJobSchema = z.strictObject({
  eventId: z.uuid(),
  orgId: OrgIdSchema,
  projectId: ProjectIdSchema,
});

/** SLA marker events are identified by the quarantine record and the job name; no notes or people travel. */
export const QuarantineSlaJobSchema = z.strictObject({
  quarantineId: z.uuid(),
  orgId: OrgIdSchema,
  projectId: ProjectIdSchema,
});
