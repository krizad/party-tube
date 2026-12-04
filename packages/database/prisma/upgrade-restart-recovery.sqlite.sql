-- Apply once if Prisma db push is unavailable.
BEGIN;
ALTER TABLE "Room" ADD COLUMN "displaySessionId" TEXT;
ALTER TABLE "Room" ADD COLUMN "displayLeaseUntil" DATETIME;
ALTER TABLE "QueueItem" ADD COLUMN "playbackPosition" REAL;
ALTER TABLE "QueueItem" ADD COLUMN "playbackPaused" BOOLEAN;
COMMIT;
