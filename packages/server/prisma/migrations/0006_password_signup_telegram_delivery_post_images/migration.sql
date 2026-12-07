CREATE TABLE "TelegramDeliveryState" (
    "userId" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "connectionKey" TEXT NOT NULL DEFAULT '',
    "attemptId" TEXT NOT NULL DEFAULT '',
    "kind" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT '',
    "failureKind" TEXT NOT NULL DEFAULT '',
    "lastAttemptAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSuccessAt" DATETIME,
    "retryAt" DATETIME,
    "nextTestAt" DATETIME,
    CONSTRAINT "TelegramDeliveryState_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "PostImageReference" (
    "postId" INTEGER NOT NULL,
    "path" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL,

    PRIMARY KEY ("postId", "path", "kind"),
    CONSTRAINT "PostImageReference_postId_fkey" FOREIGN KEY ("postId") REFERENCES "Post" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "DataMigration" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "cursor" INTEGER NOT NULL DEFAULT 0,
    "processed" INTEGER NOT NULL DEFAULT 0,
    "invalidUrls" INTEGER NOT NULL DEFAULT 0,
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" DATETIME,
    "nextBatchAt" DATETIME
);

ALTER TABLE "LoginSetting" ADD COLUMN "passwordSignupEnabled" BOOLEAN NOT NULL DEFAULT true;

CREATE INDEX "PostImageReference_path_kind_postId_idx" ON "PostImageReference"("path", "kind", "postId");

CREATE INDEX "PostImageReference_kind_updatedAt_path_idx" ON "PostImageReference"("kind", "updatedAt", "path");

CREATE INDEX "Post_authorId_deletedAt_image_updatedAt_idx" ON "Post"("authorId", "deletedAt", "image", "updatedAt");
