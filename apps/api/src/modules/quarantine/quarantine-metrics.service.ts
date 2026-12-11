import { createTenantDb, readQuarantineMetricTotals, type PrismaClient } from "@testpulse/db";
import { summarizeQuarantineMetrics, type QuarantineMetricsResponse } from "@testpulse/shared";
import { ApiError } from "../../lib/api-error";
import { scopedQuarantineRead } from "./quarantine-list.service";

export function readQuarantineMetrics(
  db: PrismaClient,
  scope: { orgId: string; projectId: string; userId: string },
): Promise<QuarantineMetricsResponse> {
  const { activeProject } = scopedQuarantineRead(scope, {});
  return createTenantDb(db, scope).$transaction(
    async (tx) => {
      if (!(await tx.project.findFirst({ where: activeProject, select: { id: true } }))) {
        throw new ApiError(404, "Project not found.", "NOT_FOUND");
      }
      const totals = await readQuarantineMetricTotals(tx, scope);
      return { success: true as const, data: summarizeQuarantineMetrics(totals) };
    },
    { isolationLevel: "RepeatableRead" },
  );
}
