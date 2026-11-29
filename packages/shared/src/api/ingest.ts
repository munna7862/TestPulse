import { z } from "zod";
import { apiSuccess } from "./envelope";
import { hasNoNul } from "./orgs";

const DatabaseStringSchema = z
  .string()
  .refine(hasNoNul, "NUL characters are not allowed.")
  .refine((value) => !/[\uD800-\uDFFF]/u.test(value), "Use well-formed Unicode.");

export const ExpectedTestCountSchema = z.int32().nonnegative();

export const StartRunBodySchema = z
  .strictObject({
    externalRunId: DatabaseStringSchema.min(1).max(200),
    branch: DatabaseStringSchema.min(1).max(255),
    commitSha: z.string().regex(/^[0-9a-f]{7,64}$/i),
    ciProvider: z.enum(["github", "gitlab", "jenkins", "circleci", "other", "local"]),
    ciJobUrl: DatabaseStringSchema.max(2048)
      .pipe(z.url({ protocol: /^https?$/ }))
      .optional(),
    environment: DatabaseStringSchema.max(100).optional(),
    shardIndex: z.int32().positive(),
    shardTotal: z.int32().positive(),
    expectedTestCount: ExpectedTestCountSchema.optional(),
    runner: z.strictObject({
      name: z.enum(["playwright", "vitest", "other"]),
      version: DatabaseStringSchema.max(50).optional(),
    }),
    reporterVersion: DatabaseStringSchema.max(50),
    startedAt: z.iso.datetime({ offset: true }),
  })
  .refine((body) => body.shardIndex <= body.shardTotal, {
    path: ["shardIndex"],
    message: "Shard index must not exceed shard total.",
  });

export const StartRunResponseSchema = apiSuccess(
  z.strictObject({
    runId: z.uuid(),
    runNumber: z.int32().positive(),
    created: z.boolean(),
    dashboardUrl: z.url({ protocol: /^https?$/ }),
  }),
);

export type StartRunBody = z.infer<typeof StartRunBodySchema>;
