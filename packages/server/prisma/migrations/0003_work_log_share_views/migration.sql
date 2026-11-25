-- CreateTable
CREATE TABLE "WorkLogShareDailyView" (
    "shareId" INTEGER NOT NULL,
    "day" DATETIME NOT NULL,
    "views" INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY ("shareId", "day"),
    CONSTRAINT "WorkLogShareDailyView_shareId_fkey" FOREIGN KEY ("shareId") REFERENCES "WorkLogShare" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

