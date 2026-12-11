-- Null means evidence has not been recorded yet. No backfill or table rewrite.
ALTER TABLE "TestCase" ADD COLUMN "flakyReasons" JSONB;
