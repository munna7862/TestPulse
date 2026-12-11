-- Notifications kept only for email when the recipient turned the bell off for that type (P07-S03).
ALTER TABLE "Notification" ADD COLUMN "inApp" BOOLEAN NOT NULL DEFAULT true;
