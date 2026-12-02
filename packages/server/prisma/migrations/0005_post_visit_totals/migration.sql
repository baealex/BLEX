CREATE TABLE "PostVisitTotal" (
    "postId" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "count" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "PostVisitTotal_postId_fkey" FOREIGN KEY ("postId") REFERENCES "Post" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

INSERT INTO "PostVisitTotal" ("postId", "count")
SELECT "postId", SUM("count") FROM "PostDailyVisit" GROUP BY "postId" HAVING SUM("count") > 0;
