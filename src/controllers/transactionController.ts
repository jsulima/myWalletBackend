import { Response } from 'express';
import { prisma } from '../utils/db';
import { recalculateSubscriptionNextPaymentDate } from './subscriptionController';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuthRequest } from '../middlewares/authMiddleware';
import { toDecimal } from '../utils/decimal';

const transactionSchema = z.object({
  walletId: z.string().uuid(),
  targetWalletId: z.string().uuid().optional(),
  categoryId: z.string().uuid(),
  amount: z.number().positive(),
  targetAmount: z.number().positive().optional(),
  type: z.enum(['INCOME', 'EXPENSE', 'TRANSFER']),
  date: z.string().datetime().optional(), // ISO string
  description: z.string().optional(),
  creditId: z.string().uuid().optional().nullable(),
  creditAmount: z.number().positive().optional().nullable(),
  subscriptionId: z.string().uuid().optional().nullable(),
  plannedExpenseId: z.string().uuid().optional().nullable(),
});

export const getTransactions = async (req: AuthRequest, res: Response) => {
  try {
    const { walletId, creditId, subscriptionId } = req.query;
    
    // Ensure the wallet belongs to the user if walletId is provided
    if (walletId) {
       const wallet = await prisma.wallet.findUnique({ where: { id: String(walletId) } });
       if (!wallet || wallet.userId !== req.userId) {
          res.status(403).json({ error: 'Access denied to this wallet' });
          return;
       }
    }

    // Ensure the credit belongs to the user if creditId is provided
    if (creditId) {
      const credit = await prisma.credit.findUnique({ where: { id: String(creditId) } });
      if (!credit || credit.userId !== req.userId) {
        res.status(403).json({ error: 'Access denied to this credit' });
        return;
      }
    }

    // Ensure the subscription belongs to the user if subscriptionId is provided
    if (subscriptionId) {
      const subscription = await prisma.subscription.findUnique({ where: { id: String(subscriptionId) } });
      if (!subscription || subscription.userId !== req.userId) {
        res.status(403).json({ error: 'Access denied to this subscription' });
        return;
      }
    }

    const whereClause: Prisma.TransactionWhereInput = subscriptionId
      ? { subscriptionId: String(subscriptionId) }
      : creditId
        ? { creditId: String(creditId) }
        : walletId
          ? { OR: [{ walletId: String(walletId) }, { targetWalletId: String(walletId) }] }
          : { OR: [{ wallet: { userId: req.userId } }, { AND: [{ targetWalletId: { not: null } }, { targetWallet: { userId: req.userId } }] }] };

    const transactions = await prisma.transaction.findMany({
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
  } catch (error: any) {
    console.error('Error in getTransactions:', error);
    res.status(500).json({ error: 'Failed to fetch transactions' });
  }
};

export const createTransaction = async (req: AuthRequest, res: Response) => {
  try {
    const data = transactionSchema.parse(req.body);
    
    // Verify wallet ownership
    const wallet = await prisma.wallet.findUnique({ where: { id: data.walletId } });
    if (!wallet || wallet.userId !== req.userId) {
      res.status(403).json({ error: 'Access denied to this wallet' });
      return;
    }

    if (data.type === 'TRANSFER') {
      if (!data.targetWalletId || !data.targetAmount) {
        res.status(400).json({ error: 'Target wallet and target amount are required for transfers' });
        return;
      }
      const targetWallet = await prisma.wallet.findUnique({ where: { id: data.targetWalletId } });
      if (!targetWallet || targetWallet.userId !== req.userId) {
        res.status(403).json({ error: 'Access denied to target wallet' });
        return;
      }
    }

    // Use Prisma transaction to ensure atomicity
    const result = await prisma.$transaction(async (tx: any) => {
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
      } else {
        const balanceChange = data.type === 'INCOME' ? data.amount : -data.amount;
        await tx.wallet.update({
          where: { id: data.walletId },
          data: { balance: { increment: balanceChange } },
        });
      }

      if (data.subscriptionId) {
        await recalculateSubscriptionNextPaymentDate(tx, data.subscriptionId);
      }

      return transaction;
    });

    res.status(201).json(result);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: error.issues });
    } else {
      res.status(500).json({ error: 'Failed to create transaction' });
    }
  }
};

export const deleteTransaction = async (req: AuthRequest, res: Response) => {
  try {
    const id = String(req.params.id);
    
    const transaction = await prisma.transaction.findUnique({
      where: { id },
      include: { wallet: true },
    });

    if (!transaction || (transaction as any).wallet.userId !== req.userId) {
      res.status(404).json({ error: 'Transaction not found or access denied' });
      return;
    }

    await prisma.$transaction(async (tx: any) => {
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
      } else {
        const balanceRevert = transaction.type === 'INCOME'
          ? toDecimal(transaction.amount).negated()
          : toDecimal(transaction.amount);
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
        await recalculateSubscriptionNextPaymentDate(tx, transaction.subscriptionId);
      }
    });

    res.json({ message: 'Transaction deleted successfully' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to delete transaction' });
  }
};

export const updateTransaction = async (req: AuthRequest, res: Response) => {
  try {
    const id = String(req.params.id);
    console.log(`Updating transaction ${id} for user ${req.userId}`);
    const data = transactionSchema.parse(req.body);

    const oldTransaction = await prisma.transaction.findUnique({
      where: { id },
      include: { wallet: true },
    });

    if (!oldTransaction) {
      console.log(`Transaction ${id} not found`);
    } else if ((oldTransaction as any).wallet.userId !== req.userId) {
      console.log(`Access denied for transaction ${id}. Owner: ${(oldTransaction as any).wallet.userId}, Req: ${req.userId}`);
    }

    if (!oldTransaction || (oldTransaction as any).wallet.userId !== req.userId) {
      res.status(404).json({ error: 'Transaction not found or access denied' });
      return;
    }

    // Verify ownership of the new wallet
    const newWallet = await prisma.wallet.findUnique({ where: { id: data.walletId } });
    if (!newWallet || newWallet.userId !== req.userId) {
      res.status(403).json({ error: 'Access denied to the new wallet' });
      return;
    }

    const result = await prisma.$transaction(async (tx: any) => {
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
      } else {
        const oldBalanceRevert = oldTransaction.type === 'INCOME'
          ? toDecimal(oldTransaction.amount).negated()
          : toDecimal(oldTransaction.amount);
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
      } else {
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
        await recalculateSubscriptionNextPaymentDate(tx, oldTransaction.subscriptionId);
      }
      if (newSubscriptionId && newSubscriptionId !== oldTransaction.subscriptionId) {
        await recalculateSubscriptionNextPaymentDate(tx, newSubscriptionId);
      }

      return updated;
    });

    res.json(result);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: error.issues });
    } else {
      res.status(500).json({ error: 'Failed to update transaction' });
    }
  }
};
