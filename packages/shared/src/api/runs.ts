import { z } from "zod";
import { RunCountersSchema } from "../events/run";
import { StartRunBodySchema } from "./ingest";
import { hasNoNul } from "./orgs";
import { ProjectIdSchema } from "./projects";

export const RunStatusSchema = z.enum(["RUNNING", "PASSED", "FAILED", "CANCELLED", "TIMED_OUT"]);
const isoTime = z.iso.datetime({ offset: true }).refine((value) => !/\.\d{4}/u.test(value), {
  message: "Use no more than three fractional second digits.",
});
const nonnegative = z.int().nonnegative();
const runId = z.string().min(1).max(100).refine(hasNoNul);

export const ProjectRunListQuerySchema = z
  .strictObject({
    status: RunStatusSchema.optional(),
    branch: StartRunBodySchema.shape.branch.optional(),
    from: isoTime.optional(),
    to: isoTime.optional(),
    limit: z
      .string()
      .regex(/^[1-9]\d{0,2}$/u)
      .transform(Number)
      .pipe(z.int().max(100))
      .default(25),
    cursor: z
      .string()
      .min(1)
      .max(1024)
      .regex(/^[A-Za-z0-9_-]+$/u)
      .optional(),
  })
  .refine(({ from, to }) => !from || !to || Date.parse(from) <= Date.parse(to), {
    path: ["to"],
    message: "The end date must be at or after the start date.",
  });

export const ProjectRunListCursorSchema = z.strictObject({ createdAt: z.iso.datetime(), id: runId });

export const ProjectRunListItemSchema = z.strictObject({
  id: runId,
  projectId: ProjectIdSchema,
  runNumber: z.int().positive(),
  branch: z.string(),
  commitSha: z.string(),
  status: RunStatusSchema,
  ciProvider: z.string(),
  createdAt: z.iso.datetime(),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
  lastActivityAt: z.iso.datetime(),
  durationMs: nonnegative.nullable(),
  expectedTestCount: nonnegative.nullable(),
  shardTotal: z.int().positive(),
  shardsCompleted: nonnegative,
  counters: RunCountersSchema,
});

export const ProjectRunListResponseSchema = z.strictObject({
  success: z.literal(true),
  data: z.array(ProjectRunListItemSchema),
  meta: z.strictObject({ cursor: z.string().nullable(), limit: z.int().min(1).max(100) }),
});

export type ProjectRunListResponse = z.infer<typeof ProjectRunListResponseSchema>;
