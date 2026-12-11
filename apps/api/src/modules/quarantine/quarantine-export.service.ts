import { createTenantDb, type PrismaClient } from "@testpulse/db";
import type { QuarantineExportQuery } from "@testpulse/shared";
import { ApiError } from "../../lib/api-error";
import { encodeCsv } from "../../lib/csv";
import { scopedQuarantineRead } from "./quarantine-list.service";

const MAX_EXPORT_ROWS = 2000;
const columns = [
  "quarantineId",
  "projectId",
  "testCaseId",
  "testCaseTitle",
  "status",
  "reason",
  "assigneeId",
  "createdById",
  "slaDueAt",
  "warnedAt",
  "escalatedAt",
  "overdueFlaggedAt",
  "createdAt",
  "updatedAt",
  "closedAt",
  "closingNote",
];

export async function exportQuarantines(
  db: PrismaClient,
  scope: { orgId: string; projectId: string; userId: string },
  query: QuarantineExportQuery,
) {
  const { activeProject, where } = scopedQuarantineRead(scope, query);
  const records = await createTenantDb(db, scope).$transaction(
    async (tx) => {
      if (!(await tx.project.findFirst({ where: activeProject, select: { id: true } }))) {
        throw new ApiError(404, "Project not found.", "NOT_FOUND");
      }
      return tx.quarantineRecord.findMany({
        where,
        take: MAX_EXPORT_ROWS + 1,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: {
          id: true,
          projectId: true,
          testCaseId: true,
          testCase: { select: { title: true } },
          status: true,
          reason: true,
          assigneeId: true,
          createdById: true,
          slaDueAt: true,
          warnedAt: true,
          escalatedAt: true,
          overdueFlaggedAt: true,
          createdAt: true,
          updatedAt: true,
          closedAt: true,
          closingNote: true,
        },
      });
    },
    { isolationLevel: "RepeatableRead" },
  );
  if (records.length > MAX_EXPORT_ROWS) {
    throw new ApiError(
      413,
      "This export has over 2,000 quarantines. Narrow the filters and try again.",
      "PAYLOAD_TOO_LARGE",
    );
  }
  return encodeCsv([
    columns,
    ...records.map((record) => [
      record.id,
      record.projectId,
      record.testCaseId,
      record.testCase.title,
      record.status,
      record.reason,
      record.assigneeId,
      record.createdById,
      record.slaDueAt.toISOString(),
      record.warnedAt?.toISOString() ?? null,
      record.escalatedAt?.toISOString() ?? null,
      record.overdueFlaggedAt?.toISOString() ?? null,
      record.createdAt.toISOString(),
      record.updatedAt.toISOString(),
      record.closedAt?.toISOString() ?? null,
      record.closingNote,
    ]),
  ]);
}
