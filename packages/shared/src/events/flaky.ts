import { z } from "zod";
import { OrgIdSchema } from "../api/orgs";
import { ProjectIdSchema } from "../api/projects";

export const FlakyStateSchema = z.enum(["STABLE", "SUSPECTED", "FLAKY"]);
export type FlakyState = z.infer<typeof FlakyStateSchema>;

export const FlakyStateEventJobSchema = z.strictObject({
  eventId: z.ulid(),
  orgId: OrgIdSchema,
  projectId: ProjectIdSchema,
});

export const FlakyStateRealtimeEventSchema = FlakyStateEventJobSchema.extend({
  type: z.literal("testcase:flaky-changed"),
  version: z.literal(1),
  occurredAt: z.iso.datetime(),
  payload: z.strictObject({
    testCaseId: z.uuid(),
    flakyState: FlakyStateSchema,
    flakyScore: z.int().min(0).max(100),
  }),
});

export type FlakyStateRealtimeEvent = z.infer<typeof FlakyStateRealtimeEventSchema>;
