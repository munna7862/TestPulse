-- Daily analytics aggregates (P08-S01): one row per project, UTC day and branch ('*' = all branches), and one per
-- test case and UTC day. Recomputed from runs that finished that day; kept beyond raw-result retention.
CREATE TABLE "ProjectDailyMetric" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "branch" TEXT NOT NULL,
    "runCount" INTEGER NOT NULL,
    "passedRunCount" INTEGER NOT NULL,
    "failedRunCount" INTEGER NOT NULL,
    "resultCount" INTEGER NOT NULL,
    "passedResultCount" INTEGER NOT NULL,
    "failedResultCount" INTEGER NOT NULL,
    "flakyResultCount" INTEGER NOT NULL,
    "skippedResultCount" INTEGER NOT NULL,
    "avgRunDurationMs" INTEGER,
    "p95RunDurationMs" INTEGER,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProjectDailyMetric_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TestCaseDailyMetric" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "testCaseId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "resultCount" INTEGER NOT NULL,
    "passedCount" INTEGER NOT NULL,
    "failedCount" INTEGER NOT NULL,
    "flakyCount" INTEGER NOT NULL,
    "skippedCount" INTEGER NOT NULL,
    "avgDurationMs" INTEGER,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TestCaseDailyMetric_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProjectDailyMetric_projectId_date_branch_key" ON "ProjectDailyMetric"("projectId", "date", "branch");
CREATE UNIQUE INDEX "TestCaseDailyMetric_testCaseId_date_key" ON "TestCaseDailyMetric"("testCaseId", "date");
CREATE INDEX "TestCaseDailyMetric_projectId_date_idx" ON "TestCaseDailyMetric"("projectId", "date");

ALTER TABLE "ProjectDailyMetric" ADD CONSTRAINT "ProjectDailyMetric_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "TestCaseDailyMetric" ADD CONSTRAINT "TestCaseDailyMetric_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "TestCaseDailyMetric" ADD CONSTRAINT "TestCaseDailyMetric_projectId_testCaseId_fkey" FOREIGN KEY ("projectId", "testCaseId") REFERENCES "TestCase"("projectId", "id") ON DELETE CASCADE ON UPDATE RESTRICT;
