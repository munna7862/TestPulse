-- Failed webhook attempts in a row (P07-S05): 20 turns the webhook off.
ALTER TABLE "Webhook" ADD COLUMN "consecutiveFailures" INTEGER NOT NULL DEFAULT 0;
