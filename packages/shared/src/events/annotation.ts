import { z } from "zod";
import { OrgIdSchema } from "../api/orgs";
import { ProjectIdSchema } from "../api/projects";

export const AnnotationCreatedEventSchema = z.strictObject({
  eventId: z.ulid(),
  type: z.literal("annotation:created"),
  version: z.literal(1),
  occurredAt: z.iso.datetime(),
  orgId: OrgIdSchema,
  projectId: ProjectIdSchema,
  payload: z.strictObject({
    annotationId: z.uuid(),
    testCaseId: z.uuid(),
    authorId: z.uuid(),
  }),
});

export type AnnotationCreatedEvent = z.infer<typeof AnnotationCreatedEventSchema>;
export type AnnotationCreatedInput = Pick<AnnotationCreatedEvent, "orgId" | "projectId" | "occurredAt" | "payload">;

/** `annotation.mentioned` job: the committed mention event id; the worker resolves the comment and recipient. */
export const AnnotationMentionJobSchema = z.strictObject({
  eventId: z.uuid(),
  orgId: OrgIdSchema,
  projectId: ProjectIdSchema,
});
