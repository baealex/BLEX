BEGIN;

DROP TABLE "CleanupConfirmation";
ALTER TABLE "FormTemplate" DROP COLUMN "isPublic";
CREATE INDEX "DeveloperRequestLog_createdAt_idx" ON "DeveloperRequestLog"("createdAt");

COMMIT;
