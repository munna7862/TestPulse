CREATE TABLE "TestResultBatch" (
  "projectId" TEXT NOT NULL,
  "runId" TEXT NOT NULL,
  "batchId" UUID NOT NULL,
  "accepted" INTEGER NOT NULL,

  CONSTRAINT "TestResultBatch_pkey" PRIMARY KEY ("projectId", "runId", "batchId"),
  CONSTRAINT "TestResultBatch_accepted_range" CHECK ("accepted" BETWEEN 1 AND 1000),
  CONSTRAINT "TestResultBatch_projectId_runId_fkey" FOREIGN KEY ("projectId", "runId")
    REFERENCES "TestRun"("projectId", "id") ON DELETE CASCADE ON UPDATE RESTRICT
);
