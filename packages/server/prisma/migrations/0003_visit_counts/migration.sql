-- CreateTable
CREATE TABLE "PostDailyVisit" (
    "postId" INTEGER NOT NULL,
    "day" DATETIME NOT NULL,
    "source" TEXT NOT NULL DEFAULT '',
    "count" INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY ("postId", "day", "source"),
    CONSTRAINT "PostDailyVisit_postId_fkey" FOREIGN KEY ("postId") REFERENCES "Post" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PostShareLinkDailyVisit" (
    "linkId" INTEGER NOT NULL,
    "day" DATETIME NOT NULL,
    "source" TEXT NOT NULL DEFAULT '',
    "count" INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY ("linkId", "day", "source"),
    CONSTRAINT "PostShareLinkDailyVisit_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "PostShareLink" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Share link clicks counted so far move to the new table, as visits from an unknown source.
INSERT INTO "PostShareLinkDailyVisit" ("linkId", "day", "count") SELECT "linkId", "day", "clicks" FROM "PostShareDailyCount";

-- DropTable
DROP TABLE "PostShareDailyCount";

-- CreateTable
CREATE TABLE "WorkLogShareDailyVisit" (
    "shareId" INTEGER NOT NULL,
    "day" DATETIME NOT NULL,
    "source" TEXT NOT NULL DEFAULT '',
    "count" INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY ("shareId", "day", "source"),
    CONSTRAINT "WorkLogShareDailyVisit_shareId_fkey" FOREIGN KEY ("shareId") REFERENCES "WorkLogShare" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
