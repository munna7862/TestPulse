import { createTenantDb, type PrismaClient } from "@testpulse/db";
import { can } from "@testpulse/shared";
import { ApiError } from "../../lib/api-error";

type Scope = { orgId: string; projectId: string; userId: string };
type Target = { testCaseId: string; annotationId: string };
type Mutation = { kind: "edit"; body: string } | { kind: "delete" };

const missing = () => new ApiError(404, "Annotation not found.", "NOT_FOUND");
const forbidden = () => new ApiError(403, "Your role does not allow changing this annotation.", "FORBIDDEN");

export async function modifyAnnotation(
  db: PrismaClient,
  scope: Scope,
  { testCaseId, annotationId }: Target,
  mutation: Mutation,
) {
  const { orgId, projectId, userId } = scope;
  try {
    return await createTenantDb(db, scope).$transaction(
      async (tx) => {
        const actor = await tx.orgMember.findFirst({
          where: { userId, org: { deletedAt: null }, user: { deletedAt: null } },
          select: { role: true, user: { select: { name: true } } },
        });
        if (!actor) throw missing();
        if (!can(actor.role, "annotation.editOwn")) throw forbidden();

        const testCase = await tx.testCase.findFirst({
          where: { id: testCaseId, project: { id: projectId, deletedAt: null, org: { id: orgId, deletedAt: null } } },
          select: { id: true },
        });
        if (!testCase) throw missing();

        const activeNote = { id: annotationId, testCaseId, deletedAt: null };
        const note = await tx.annotation.findFirst({
          where: activeNote,
          select: { authorId: true, createdAt: true },
        });
        if (!note) throw missing();
        const canModerate = mutation.kind === "delete" && can(actor.role, "annotation.deleteAny");
        if (note.authorId !== userId && !canModerate) throw forbidden();

        const changedAt = new Date();
        const updated = await tx.annotation.updateMany({
          where: { ...activeNote, ...(canModerate ? {} : { authorId: userId }) },
          data: mutation.kind === "edit" ? { body: mutation.body, editedAt: changedAt } : { deletedAt: changedAt },
        });
        if (updated.count !== 1) throw missing();
        return { createdAt: note.createdAt, changedAt, authorName: actor.user.name };
      },
      { isolationLevel: "Serializable" },
    );
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2034") {
      throw new ApiError(409, "The annotation changed. Refresh before trying again.", "CONFLICT");
    }
    throw error;
  }
}
