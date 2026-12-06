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
