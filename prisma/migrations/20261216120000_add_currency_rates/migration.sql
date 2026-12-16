-- CreateTable
CREATE TABLE `CurrencyRate` (
    `id` VARCHAR(191) NOT NULL,
    `from` VARCHAR(191) NOT NULL,
    `to` VARCHAR(191) NOT NULL,
    `rate` DOUBLE NOT NULL,
    `source` VARCHAR(191) NOT NULL DEFAULT 'monobank',
    `fetchedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `CurrencyRate_fetchedAt_idx`(`fetchedAt`),
    UNIQUE INDEX `CurrencyRate_from_to_key`(`from`, `to`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
