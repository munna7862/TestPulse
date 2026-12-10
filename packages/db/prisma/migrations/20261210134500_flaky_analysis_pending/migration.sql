BEGIN;

ALTER TABLE "TestRun" ADD COLUMN "flakyAnalysisPending" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "TestRun_flakyAnalysisPending_id_idx" ON "TestRun" ("flakyAnalysisPending", "id");

COMMIT;
