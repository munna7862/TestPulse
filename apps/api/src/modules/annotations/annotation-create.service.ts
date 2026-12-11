import { createTenantDb, type PrismaClient } from "@testpulse/db";
import { can, type CreateAnnotationBody } from "@testpulse/shared";
import { ApiError } from "../../lib/api-error";

type Scope = { orgId: string; projectId: string; userId: string };

export async function createAnnotation(
  db: PrismaClient,
  scope: Scope,
  testCaseId: string,
  { body }: CreateAnnotationBody,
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

      const record = await tx.annotation.create({
        data: { projectId, testCaseId, authorId: userId, body },
        select: { id: true, createdAt: true, body: true },
      });
      return { record, authorName: actor.user.name };
    },
    { isolationLevel: "Serializable" },
  );
}
