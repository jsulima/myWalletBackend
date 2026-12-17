"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.updateTransaction = exports.deleteTransaction = exports.createTransaction = exports.getTransactions = void 0;
const db_1 = require("../utils/db");
const subscriptionController_1 = require("./subscriptionController");
const zod_1 = require("zod");
const decimal_1 = require("../utils/decimal");
const transactionSchema = zod_1.z.object({
    walletId: zod_1.z.string().uuid(),
    targetWalletId: zod_1.z.string().uuid().optional(),
    categoryId: zod_1.z.string().uuid(),
    amount: zod_1.z.number().positive(),
    targetAmount: zod_1.z.number().positive().optional(),
    type: zod_1.z.enum(['INCOME', 'EXPENSE', 'TRANSFER']),
    date: zod_1.z.string().datetime().optional(), // ISO string
    description: zod_1.z.string().optional(),
    creditId: zod_1.z.string().uuid().optional().nullable(),
    creditAmount: zod_1.z.number().positive().optional().nullable(),
    subscriptionId: zod_1.z.string().uuid().optional().nullable(),
    plannedExpenseId: zod_1.z.string().uuid().optional().nullable(),
});
const getTransactions = async (req, res) => {
    try {
        const { walletId, creditId, subscriptionId } = req.query;
        // Ensure the wallet belongs to the user if walletId is provided
        if (walletId) {
            const wallet = await db_1.prisma.wallet.findUnique({ where: { id: String(walletId) } });
            if (!wallet || wallet.userId !== req.userId) {
                res.status(403).json({ error: 'Access denied to this wallet' });
                return;
            }
        }
        // Ensure the credit belongs to the user if creditId is provided
        if (creditId) {
            const credit = await db_1.prisma.credit.findUnique({ where: { id: String(creditId) } });
            if (!credit || credit.userId !== req.userId) {
                res.status(403).json({ error: 'Access denied to this credit' });
                return;
            }
        }
        // Ensure the subscription belongs to the user if subscriptionId is provided
        if (subscriptionId) {
            const subscription = await db_1.prisma.subscription.findUnique({ where: { id: String(subscriptionId) } });
            if (!subscription || subscription.userId !== req.userId) {
                res.status(403).json({ error: 'Access denied to this subscription' });
                return;
            }
        }
        const whereClause = subscriptionId
            ? { subscriptionId: String(subscriptionId) }
            : creditId
                ? { creditId: String(creditId) }
                : walletId
                    ? { OR: [{ walletId: String(walletId) }, { targetWalletId: String(walletId) }] }
                    : { OR: [{ wallet: { userId: req.userId } }, { AND: [{ targetWalletId: { not: null } }, { targetWallet: { userId: req.userId } }] }] };
        const transactions = await db_1.prisma.transaction.findMany({
            where: whereClause,
            select: {
                id: true,
                walletId: true,
                targetWalletId: true,
                categoryId: true,
                transferId: true,
                creditId: true,
                subscriptionId: true,
                plannedExpenseId: true,
                amount: true,
                targetAmount: true,
                creditAmount: true,
                type: true,
                date: true,
                description: true,
                createdAt: true,
                category: true,
                wallet: {
                    select: {
                        id: true,
                        name: true,
                        currency: true,
                        balance: true,
                    }
                },
                targetWallet: {
                    select: {
                        id: true,
                        name: true,
                        currency: true,
                        balance: true,
                    }
                },
            },
            orderBy: [
                { date: 'desc' },
                { createdAt: 'desc' }
            ],
        });
        res.json(transactions);
    }
    catch (error) {
        console.error('Error in getTransactions:', error);
        res.status(500).json({ error: 'Failed to fetch transactions' });
    }
};
exports.getTransactions = getTransactions;
const createTransaction = async (req, res) => {
    try {
        const data = transactionSchema.parse(req.body);
        // Verify wallet ownership
        const wallet = await db_1.prisma.wallet.findUnique({ where: { id: data.walletId } });
        if (!wallet || wallet.userId !== req.userId) {
            res.status(403).json({ error: 'Access denied to this wallet' });
            return;
        }
        if (data.type === 'TRANSFER') {
            if (!data.targetWalletId || !data.targetAmount) {
                res.status(400).json({ error: 'Target wallet and target amount are required for transfers' });
                return;
            }
            const targetWallet = await db_1.prisma.wallet.findUnique({ where: { id: data.targetWalletId } });
            if (!targetWallet || targetWallet.userId !== req.userId) {
                res.status(403).json({ error: 'Access denied to target wallet' });
                return;
            }
        }
        // Use Prisma transaction to ensure atomicity
        const result = await db_1.prisma.$transaction(async (tx) => {
            const transaction = await tx.transaction.create({
                data: {
                    ...data,
                    date: data.date ? new Date(data.date) : undefined,
                },
            });
            if (data.type === 'TRANSFER') {
                // Source wallet (Expense side)
                await tx.wallet.update({
                    where: { id: data.walletId },
                    data: { balance: { decrement: data.amount } },
                });
                // Target wallet (Income side)
                await tx.wallet.update({
                    where: { id: data.targetWalletId },
                    data: { balance: { increment: data.targetAmount } },
                });
            }
            else {
                const balanceChange = data.type === 'INCOME' ? data.amount : -data.amount;
                await tx.wallet.update({
                    where: { id: data.walletId },
                    data: { balance: { increment: balanceChange } },
                });
            }
            if (data.subscriptionId) {
                await (0, subscriptionController_1.recalculateSubscriptionNextPaymentDate)(tx, data.subscriptionId);
            }
            return transaction;
        });
        res.status(201).json(result);
    }
    catch (error) {
        if (error instanceof zod_1.z.ZodError) {
            res.status(400).json({ error: error.issues });
        }
        else {
            res.status(500).json({ error: 'Failed to create transaction' });
        }
    }
};
exports.createTransaction = createTransaction;
const deleteTransaction = async (req, res) => {
    try {
        const id = String(req.params.id);
        const transaction = await db_1.prisma.transaction.findUnique({
            where: { id },
            include: { wallet: true },
        });
        if (!transaction || transaction.wallet.userId !== req.userId) {
            res.status(404).json({ error: 'Transaction not found or access denied' });
            return;
        }
        await db_1.prisma.$transaction(async (tx) => {
            await tx.transaction.delete({ where: { id } });
            if (transaction.type === 'TRANSFER') {
                // Revert source (was decrement, so increment back)
                await tx.wallet.update({
                    where: { id: transaction.walletId },
                    data: { balance: { increment: transaction.amount } },
                });
                // Revert target (was increment, so decrement back)
                if (transaction.targetWalletId) {
                    await tx.wallet.update({
                        where: { id: transaction.targetWalletId },
                        data: { balance: { decrement: transaction.targetAmount } },
                    });
                }
            }
            else {
                const balanceRevert = transaction.type === 'INCOME'
                    ? (0, decimal_1.toDecimal)(transaction.amount).negated()
                    : (0, decimal_1.toDecimal)(transaction.amount);
                await tx.wallet.update({
                    where: { id: transaction.walletId },
                    data: { balance: { increment: balanceRevert } },
                });
            }
            // Revert Credit balance if applicable
            console.log(`Checking credit sync for transaction: ${transaction.id}, creditId: ${transaction.creditId}, creditAmount: ${transaction.creditAmount}`);
            if (transaction.creditId && transaction.creditAmount) {
                console.log(`Reverting credit balance for credit: ${transaction.creditId} by ${transaction.creditAmount}`);
                await tx.credit.update({
                    where: { id: transaction.creditId },
                    data: {
                        paidAmount: { decrement: transaction.creditAmount },
                        remainingAmount: { increment: transaction.creditAmount },
                    },
                });
            }
            // Revert/Sync Subscription nextPaymentDate
            if (transaction.subscriptionId) {
                await (0, subscriptionController_1.recalculateSubscriptionNextPaymentDate)(tx, transaction.subscriptionId);
            }
        });
        res.json({ message: 'Transaction deleted successfully' });
    }
    catch (error) {
        res.status(500).json({ error: 'Failed to delete transaction' });
    }
};
exports.deleteTransaction = deleteTransaction;
const updateTransaction = async (req, res) => {
    try {
        const id = String(req.params.id);
        console.log(`Updating transaction ${id} for user ${req.userId}`);
        const data = transactionSchema.parse(req.body);
        const oldTransaction = await db_1.prisma.transaction.findUnique({
            where: { id },
            include: { wallet: true },
        });
        if (!oldTransaction) {
            console.log(`Transaction ${id} not found`);
        }
        else if (oldTransaction.wallet.userId !== req.userId) {
            console.log(`Access denied for transaction ${id}. Owner: ${oldTransaction.wallet.userId}, Req: ${req.userId}`);
        }
        if (!oldTransaction || oldTransaction.wallet.userId !== req.userId) {
            res.status(404).json({ error: 'Transaction not found or access denied' });
            return;
        }
        // Verify ownership of the new wallet
        const newWallet = await db_1.prisma.wallet.findUnique({ where: { id: data.walletId } });
        if (!newWallet || newWallet.userId !== req.userId) {
            res.status(403).json({ error: 'Access denied to the new wallet' });
            return;
        }
        const result = await db_1.prisma.$transaction(async (tx) => {
            // 1. Reverse old transaction effect
            if (oldTransaction.type === 'TRANSFER') {
                await tx.wallet.update({
                    where: { id: oldTransaction.walletId },
                    data: { balance: { increment: oldTransaction.amount } },
                });
                if (oldTransaction.targetWalletId) {
                    await tx.wallet.update({
                        where: { id: oldTransaction.targetWalletId },
                        data: { balance: { decrement: oldTransaction.targetAmount } },
                    });
                }
            }
            else {
                const oldBalanceRevert = oldTransaction.type === 'INCOME'
                    ? (0, decimal_1.toDecimal)(oldTransaction.amount).negated()
                    : (0, decimal_1.toDecimal)(oldTransaction.amount);
                await tx.wallet.update({
                    where: { id: oldTransaction.walletId },
                    data: { balance: { increment: oldBalanceRevert } },
                });
            }
            // 2. Apply new transaction effect
            if (data.type === 'TRANSFER') {
                // Source wallet (Expense side)
                await tx.wallet.update({
                    where: { id: data.walletId },
                    data: { balance: { decrement: data.amount } },
                });
                // Target wallet (Income side)
                if (data.targetWalletId && data.targetAmount) {
                    await tx.wallet.update({
                        where: { id: data.targetWalletId },
                        data: { balance: { increment: data.targetAmount } },
                    });
                }
            }
            else {
                const newBalanceChange = data.type === 'INCOME' ? data.amount : -data.amount;
                await tx.wallet.update({
                    where: { id: data.walletId },
                    data: { balance: { increment: newBalanceChange } },
                });
            }
            const newCreditId = data.creditId !== undefined ? data.creditId : oldTransaction.creditId;
            const newCreditAmount = data.creditAmount !== undefined ? data.creditAmount : oldTransaction.creditAmount;
            const newSubscriptionId = data.subscriptionId !== undefined ? data.subscriptionId : oldTransaction.subscriptionId;
            // Handle Credit balance changes
            if (oldTransaction.creditId !== newCreditId || oldTransaction.creditAmount !== newCreditAmount) {
                // 1. Revert old credit effect if it existed
                if (oldTransaction.creditId && oldTransaction.creditAmount) {
                    await tx.credit.update({
                        where: { id: oldTransaction.creditId },
                        data: {
                            paidAmount: { decrement: oldTransaction.creditAmount },
                            remainingAmount: { increment: oldTransaction.creditAmount },
                        },
                    });
                }
                // 2. Apply new credit effect if it exists
                if (newCreditId && newCreditAmount) {
                    await tx.credit.update({
                        where: { id: newCreditId },
                        data: {
                            paidAmount: { increment: newCreditAmount },
                            remainingAmount: { decrement: newCreditAmount },
                        },
                    });
                }
            }
            // 3. Update transaction record
            const updated = await tx.transaction.update({
                where: { id },
                data: {
                    ...data,
                    creditId: data.creditId,
                    creditAmount: data.creditAmount,
                    subscriptionId: data.subscriptionId,
                    plannedExpenseId: data.plannedExpenseId,
                    date: data.date ? new Date(data.date) : undefined,
                },
            });
            // 4. Sync Subscriptions (handles old/new/date changes)
            if (oldTransaction.subscriptionId) {
                await (0, subscriptionController_1.recalculateSubscriptionNextPaymentDate)(tx, oldTransaction.subscriptionId);
            }
            if (newSubscriptionId && newSubscriptionId !== oldTransaction.subscriptionId) {
                await (0, subscriptionController_1.recalculateSubscriptionNextPaymentDate)(tx, newSubscriptionId);
            }
            return updated;
        });
        res.json(result);
    }
    catch (error) {
        if (error instanceof zod_1.z.ZodError) {
            res.status(400).json({ error: error.issues });
        }
        else {
            res.status(500).json({ error: 'Failed to update transaction' });
        }
    }
};
exports.updateTransaction = updateTransaction;
