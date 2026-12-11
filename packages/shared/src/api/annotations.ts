import { z } from "zod";
import { hasNoNul } from "./orgs";
import { ProjectTestCaseParamsSchema } from "./test-cases";

export const AnnotationListQuerySchema = z.strictObject({
  cursor: z.uuid().optional(),
  limit: z
    .string()
    .regex(/^[1-9]\d{0,2}$/u)
    .transform(Number)
    .pipe(z.int().max(100))
    .default(20),
});

export type AnnotationListQuery = z.infer<typeof AnnotationListQuerySchema>;

export const ProjectAnnotationParamsSchema = ProjectTestCaseParamsSchema.extend({ annotationId: z.uuid() });

export const AnnotationBodySchema = z.strictObject({
  body: z.string().trim().min(1).max(5000).refine(hasNoNul),
  mentionUserIds: z
    .array(z.string().toLowerCase().pipe(z.uuid()))
    .max(20)
    .refine((ids) => new Set(ids).size === ids.length, "Mention recipients must be distinct.")
    .optional(),
});

export type AnnotationBody = z.infer<typeof AnnotationBodySchema>;

const AnnotationItemSchema = ProjectTestCaseParamsSchema.extend({
  id: z.uuid(),
  body: z.string().min(1).max(5000),
  authorName: z.string().nullable(),
  authoredByRequester: z.boolean(),
  createdAt: z.iso.datetime(),
  editedAt: z.iso.datetime().nullable(),
});

export const AnnotationListResponseSchema = z.strictObject({
  success: z.literal(true),
  data: z.array(AnnotationItemSchema).max(100),
  meta: z.strictObject({ cursor: z.uuid().nullable(), limit: z.int().min(1).max(100) }),
});

export const AnnotationWriteResponseSchema = z.strictObject({
  success: z.literal(true),
  data: AnnotationItemSchema,
});
