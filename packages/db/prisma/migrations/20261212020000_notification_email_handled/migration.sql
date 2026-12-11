-- Notification email (P07-S02): marks each notification once its email was sent or deliberately skipped.
ALTER TABLE "Notification" ADD COLUMN "emailHandledAt" TIMESTAMP(3);

CREATE INDEX "Notification_emailHandledAt_createdAt_idx" ON "Notification" ("emailHandledAt", "createdAt");
