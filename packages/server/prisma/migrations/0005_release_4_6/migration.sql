CREATE TABLE "PostVisitTotal" (
    "postId" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "count" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "PostVisitTotal_postId_fkey" FOREIGN KEY ("postId") REFERENCES "Post" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

INSERT INTO "PostVisitTotal" ("postId", "count")
SELECT "postId", SUM("count") FROM "PostDailyVisit" GROUP BY "postId" HAVING SUM("count") > 0;

CREATE INDEX "PostDailyVisit_postId_day_source_count_idx" ON "PostDailyVisit"("postId", "day", "source", "count");

BEGIN;

DROP TABLE "CleanupConfirmation";
ALTER TABLE "FormTemplate" DROP COLUMN "isPublic";
CREATE INDEX "DeveloperRequestLog_createdAt_idx" ON "DeveloperRequestLog"("createdAt");

COMMIT;

ALTER TABLE "TwoFactorAuth" ADD COLUMN "lastUsedStep" INTEGER;

PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_WebhookDelivery" (
    "postId" INTEGER NOT NULL,
    "channelId" INTEGER NOT NULL,
    "availableAt" DATETIME NOT NULL,
    "isDone" BOOLEAN NOT NULL DEFAULT false,
    "attempts" INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY ("postId", "channelId"),
    CONSTRAINT "WebhookDelivery_postId_fkey" FOREIGN KEY ("postId") REFERENCES "Post" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "WebhookDelivery_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "WebhookChannel" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_WebhookDelivery" ("availableAt", "channelId", "isDone", "postId") SELECT "availableAt", "channelId", "isDone", "postId" FROM "WebhookDelivery";
DROP TABLE "WebhookDelivery";
ALTER TABLE "new_WebhookDelivery" RENAME TO "WebhookDelivery";
CREATE INDEX "WebhookDelivery_isDone_availableAt_idx" ON "WebhookDelivery"("isDone", "availableAt");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
