import { z } from "zod";
import { OrgIdSchema } from "../api/orgs";
import { ProjectIdSchema } from "../api/projects";

const NonnegativeIntegerSchema = z.int().nonnegative();
const RunIdSchema = z.uuid();
const RunProgressResultSchema = z.strictObject({
  testCaseId: z.uuid(),
  title: z.string().min(1).max(1024),
  status: z.enum(["PASSED", "FAILED", "SKIPPED", "FLAKY"]),
  durationMs: NonnegativeIntegerSchema,
  quarantined: z.boolean().optional(),
});

export const RunCountersSchema = z.strictObject({
  total: NonnegativeIntegerSchema,
  passed: NonnegativeIntegerSchema,
  failed: NonnegativeIntegerSchema,
  skipped: NonnegativeIntegerSchema,
  flaky: NonnegativeIntegerSchema,
  quarantinedFailed: NonnegativeIntegerSchema,
});

const runEventEnvelope = {
  eventId: z.ulid(),
  version: z.literal(1),
  occurredAt: z.iso.datetime(),
  orgId: OrgIdSchema,
  projectId: ProjectIdSchema,
};

export const RunRealtimeEventSchema = z.discriminatedUnion("type", [
  z.strictObject({
    ...runEventEnvelope,
    type: z.literal("run:started"),
    payload: z.strictObject({
      runId: RunIdSchema,
      runNumber: z.int().positive(),
      branch: z.string().min(1).max(255),
      commitSha: z.string().regex(/^[a-f0-9]{7,64}$/i),
      startedAt: z.iso.datetime(),
      shardTotal: z.int().positive().optional(),
      expectedTestCount: NonnegativeIntegerSchema.optional(),
    }),
  }),
  z.strictObject({
    ...runEventEnvelope,
    type: z.literal("run:progress"),
    payload: z.strictObject({
      runId: RunIdSchema,
      counters: RunCountersSchema,
      expectedTestCount: NonnegativeIntegerSchema.optional(),
      results: z.array(RunProgressResultSchema).max(1000),
    }),
  }),
  z.strictObject({
    ...runEventEnvelope,
    type: z.literal("run:completed"),
    payload: z.strictObject({
      runId: RunIdSchema,
      status: z.enum(["PASSED", "FAILED", "CANCELLED", "TIMED_OUT"]),
      counters: RunCountersSchema,
      durationMs: NonnegativeIntegerSchema,
      quarantineUnblocked: z.boolean().optional(),
    }),
  }),
]);

export type RunRealtimeEvent = z.infer<typeof RunRealtimeEventSchema>;

export const RunCompletionJobSchema = z.strictObject({
  orgId: OrgIdSchema,
  projectId: ProjectIdSchema,
  runId: RunIdSchema,
});
