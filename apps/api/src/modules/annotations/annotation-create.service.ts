import { createTenantDb, type PrismaClient } from "@testpulse/db";
import { can, type AnnotationBody } from "@testpulse/shared";
import { ApiError } from "../../lib/api-error";
import { recordAnnotationMentions, resolveMentionRecipients } from "./annotation-mentions";

type Scope = { orgId: string; projectId: string; userId: string };

export async function createAnnotation(
  db: PrismaClient,
  scope: Scope,
  testCaseId: string,
  { body, mentionUserIds = [] }: AnnotationBody,
) {
  const { orgId, projectId, userId } = scope;
  return createTenantDb(db, scope).$transaction(
    async (tx) => {
      const actor = await tx.orgMember.findFirst({
        where: { userId, user: { deletedAt: null }, org: { deletedAt: null } },
        select: { role: true, user: { select: { name: true } } },
      });
      if (!actor) throw new ApiError(404, "Project not found.", "NOT_FOUND");
      if (!can(actor.role, "annotation.create")) {
        throw new ApiError(403, "Your role does not allow posting comments.", "FORBIDDEN");
      }
      const testCase = await tx.testCase.findFirst({
        where: { id: testCaseId, project: { id: projectId, deletedAt: null, org: { id: orgId, deletedAt: null } } },
        select: { id: true },
      });
      if (!testCase) throw new ApiError(404, "Test case not found.", "NOT_FOUND");

      const mentionedUserIds = await resolveMentionRecipients(tx, userId, mentionUserIds);
      const record = await tx.annotation.create({
        data: { projectId, testCaseId, authorId: userId, body, mentionedUserIds },
        select: { id: true, createdAt: true, body: true },
      });
      await recordAnnotationMentions(tx, projectId, record.id, mentionedUserIds);
      return { record, authorName: actor.user.name };
    },
    { isolationLevel: "Serializable" },
  );
}
