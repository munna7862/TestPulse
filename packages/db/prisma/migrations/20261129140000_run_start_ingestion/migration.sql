BEGIN;

ALTER TABLE "Organization"
  ADD COLUMN "runQuotaMonth" TIMESTAMP(3),
  ADD COLUMN "runQuotaCount" INTEGER NOT NULL DEFAULT 0,
  ADD CONSTRAINT "Organization_runQuotaCount_nonnegative" CHECK ("runQuotaCount" >= 0);

CREATE TABLE "TestRunShard" (
  "projectId" TEXT NOT NULL,
  "runId" TEXT NOT NULL,
  "shardIndex" INTEGER NOT NULL,
  "expectedTestCount" INTEGER,

  CONSTRAINT "TestRunShard_pkey" PRIMARY KEY ("projectId", "runId", "shardIndex"),
  CONSTRAINT "TestRunShard_shardIndex_positive" CHECK ("shardIndex" > 0),
  CONSTRAINT "TestRunShard_expectedTestCount_nonnegative" CHECK ("expectedTestCount" >= 0),
  CONSTRAINT "TestRunShard_projectId_runId_fkey" FOREIGN KEY ("projectId", "runId")
    REFERENCES "TestRun"("projectId", "id") ON DELETE CASCADE ON UPDATE RESTRICT
);

-- Preserve issued run numbers, including data created before the start endpoint was available.
UPDATE "Project" AS project
SET "runCounter" = latest."runNumber"
FROM (
  SELECT "projectId", MAX("runNumber") AS "runNumber" FROM "TestRun" GROUP BY "projectId"
) AS latest
WHERE project."id" = latest."projectId" AND project."runCounter" < latest."runNumber";

-- Count existing rows in the active UTC quota period using server-side creation time.
WITH period AS (SELECT date_trunc('month', CURRENT_TIMESTAMP AT TIME ZONE 'UTC') AS month),
usage AS (
  SELECT project."orgId", period.month, COUNT(*)::INTEGER AS count
  FROM "TestRun" AS run
  JOIN "Project" AS project ON project."id" = run."projectId"
  CROSS JOIN period
  WHERE run."createdAt" >= period.month AND run."createdAt" < period.month + INTERVAL '1 month'
  GROUP BY project."orgId", period.month
)
UPDATE "Organization" AS org
SET "runQuotaMonth" = usage.month, "runQuotaCount" = usage.count
FROM usage WHERE org."id" = usage."orgId";

COMMIT;
