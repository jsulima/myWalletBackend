-- AlterTable
ALTER TABLE `Wallet` MODIFY `balance` DECIMAL(18, 2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE `Transaction` MODIFY `amount` DECIMAL(18, 2) NOT NULL,
    MODIFY `targetAmount` DECIMAL(18, 2) NULL,
    MODIFY `creditAmount` DECIMAL(18, 2) NULL;

-- AlterTable
ALTER TABLE `Transfer` MODIFY `sourceAmount` DECIMAL(18, 2) NOT NULL,
    MODIFY `targetAmount` DECIMAL(18, 2) NOT NULL,
    MODIFY `exchangeRate` DECIMAL(18, 8) NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE `Budget` MODIFY `limit` DECIMAL(18, 2) NOT NULL;

-- AlterTable
ALTER TABLE `SavingGoal` MODIFY `targetAmount` DECIMAL(18, 2) NOT NULL,
    MODIFY `currentAmount` DECIMAL(18, 2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE `Credit` MODIFY `totalAmount` DECIMAL(18, 2) NOT NULL,
    MODIFY `paidAmount` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    MODIFY `remainingAmount` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    MODIFY `interestRate` DECIMAL(5, 2) NULL DEFAULT 0,
    MODIFY `monthlyPayment` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    MODIFY `commission` DECIMAL(18, 2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE `CurrencyRate` MODIFY `rate` DECIMAL(18, 8) NOT NULL;

-- AlterTable
ALTER TABLE `PlannedExpense` MODIFY `expectedAmount` DECIMAL(18, 2) NOT NULL;

-- AlterTable
ALTER TABLE `Subscription` MODIFY `amount` DECIMAL(18, 2) NOT NULL;
