-- Apply once to an existing PartyTube MySQL/MariaDB database before starting the upgraded API.
ALTER TABLE `Room`
    ADD COLUMN `fairQueue` BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN `guestApproval` BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN `guestSeek` BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN `karaoke` BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN `skipMode` VARCHAR(191) NOT NULL DEFAULT 'off',
    ADD COLUMN `skipThreshold` INTEGER NOT NULL DEFAULT 2;

ALTER TABLE `QueueItem` ADD COLUMN `singer` VARCHAR(191) NULL;
