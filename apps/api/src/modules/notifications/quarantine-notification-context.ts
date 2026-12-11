import type { TenantTransaction } from "@testpulse/db";

const TEXT_LIMIT = 200;

export const clipNotificationText = (text: string) =>
  text.length > TEXT_LIMIT ? `${text.slice(0, TEXT_LIMIT - 1)}…` : text;

/** What a quarantine notification may show: the test title, project name and an in-app link. Never notes or reasons. */
export async function readQuarantineNotificationContext(
  tx: TenantTransaction,
  scope: { projectId: string; quarantineId: string },
) {
  const record = await tx.quarantineRecord.findFirst({
    where: { id: scope.quarantineId, projectId: scope.projectId },
    select: {
      assigneeId: true,
      testCase: { select: { title: true } },
      project: { select: { name: true, slug: true, org: { select: { slug: true } } } },
    },
  });
  if (!record) return null;
  const { project } = record;
  return {
    assigneeId: record.assigneeId,
    testTitle: record.testCase.title,
    projectName: project.name,
    linkPath: `/o/${project.org.slug}/p/${project.slug}/quarantines/${scope.quarantineId}`,
  };
}
