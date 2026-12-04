-- Apply once before starting the restart recovery release.
ALTER TABLE `Room`
    ADD COLUMN `displaySessionId` VARCHAR(191) NULL,
    ADD COLUMN `displayLeaseUntil` DATETIME(3) NULL;

ALTER TABLE `QueueItem`
    ADD COLUMN `playbackPosition` DOUBLE NULL,
    ADD COLUMN `playbackPaused` BOOLEAN NULL;
