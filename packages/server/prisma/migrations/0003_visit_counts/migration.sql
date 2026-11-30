-- CreateTable
CREATE TABLE "PostDailyView" (
    "postId" INTEGER NOT NULL,
    "day" DATETIME NOT NULL,
    "source" TEXT NOT NULL DEFAULT '',
    "views" INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY ("postId", "day", "source"),
    CONSTRAINT "PostDailyView_postId_fkey" FOREIGN KEY ("postId") REFERENCES "Post" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "WorkLogShareDailyView" (
    "shareId" INTEGER NOT NULL,
    "day" DATETIME NOT NULL,
    "source" TEXT NOT NULL DEFAULT '',
    "views" INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY ("shareId", "day", "source"),
    CONSTRAINT "WorkLogShareDailyView_shareId_fkey" FOREIGN KEY ("shareId") REFERENCES "WorkLogShare" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_PostShareDailyCount" (
    "linkId" INTEGER NOT NULL,
    "day" DATETIME NOT NULL,
    "source" TEXT NOT NULL DEFAULT '',
    "clicks" INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY ("linkId", "day", "source"),
    CONSTRAINT "PostShareDailyCount_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "PostShareLink" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_PostShareDailyCount" ("clicks", "day", "linkId") SELECT "clicks", "day", "linkId" FROM "PostShareDailyCount";
DROP TABLE "PostShareDailyCount";
ALTER TABLE "new_PostShareDailyCount" RENAME TO "PostShareDailyCount";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

