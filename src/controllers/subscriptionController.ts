import { Response } from 'express';
import { prisma } from '../utils/db';
import { z } from 'zod';
import { AuthRequest } from '../middlewares/authMiddleware';
import { SubscriptionFrequency, SubscriptionStatus } from '@prisma/client';
import { convertAmount } from '../services/currencyService';
import { toNumber } from '../utils/decimal';

const subscriptionSchema = z.object({
  name: z.string().min(1),
  amount: z.number().positive(),
  currency: z.string().optional(),
  frequency: z.nativeEnum(SubscriptionFrequency).optional().default(SubscriptionFrequency.MONTHLY),
  status: z.nativeEnum(SubscriptionStatus).optional().default(SubscriptionStatus.ACTIVE),
  startDate: z.string().datetime().optional(),
  nextPaymentDate: z.string().datetime().optional().nullable(),
  categoryId: z.string().uuid().optional().nullable(),
  walletId: z.string().uuid(),
  note: z.string().optional().nullable(),
});

export const getSubscriptions = async (req: AuthRequest, res: Response) => {
  try {
    const subscriptions = await prisma.subscription.findMany({
      where: { userId: req.userId },
      include: { 
        category: true,
        wallet: true 
      },
      orderBy: { nextPaymentDate: 'asc' },
    });

    // SELF-HEALING: Check and repair stale subscriptions (due today or in the past)
    // This addresses "current user situations" by syncing with transaction history on the fly.
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const staleSubs = subscriptions.filter(sub => {
        if (sub.status !== SubscriptionStatus.ACTIVE) return false;
        const nextDate = new Date(sub.nextPaymentDate);
        nextDate.setHours(0, 0, 0, 0);
        return nextDate < today;
    });

    if (staleSubs.length > 0) {
        await Promise.all(staleSubs.map(sub => recalculateSubscriptionNextPaymentDate(prisma, sub.id)));
        
        // Refetch subscriptions after repair to return accurate data
        const updatedSubscriptions = await prisma.subscription.findMany({
            where: { userId: req.userId },
            include: { 
              category: true,
              wallet: true 
            },
            orderBy: { nextPaymentDate: 'asc' },
        });
        return res.json(updatedSubscriptions);
    }

    res.json(subscriptions);
  } catch (error) {
    console.error('Error fetching subscriptions:', error);
    res.status(500).json({ error: 'Failed to fetch subscriptions' });
  }
};

export const createSubscription = async (req: AuthRequest, res: Response) => {
  try {
    const data = subscriptionSchema.parse(req.body);

    // Ownership checks must happen before any balance is touched. Without them
    // a known wallet/category UUID from another user could be charged here.
    const wallet = await prisma.wallet.findUnique({ where: { id: data.walletId } });
    if (!wallet || wallet.userId !== req.userId) {
      return res.status(403).json({ error: 'Access denied to this wallet' });
    }

    if (data.categoryId) {
      const category = await prisma.category.findUnique({ where: { id: data.categoryId } });
      if (!category || (category.userId !== req.userId && category.userId !== null)) {
        return res.status(403).json({ error: 'Access denied to this category' });
      }
    }

    const startDate = data.startDate ? new Date(data.startDate) : new Date();
    
    // Calculate Next Payment Date
    const nextPaymentDate = calculateNextPaymentDate(startDate, data.frequency || SubscriptionFrequency.MONTHLY);

    // Check if we should pay now (if startDate is today or in the past)
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const isInitialPayment = startDate <= today;

    // Resolve rates/defaults before opening the transaction: neither network
    // calls nor extra lookups should hold DB locks while the payment is written.
    const subscriptionCurrency = data.currency || 'USD';
    const payment = isInitialPayment
      ? await convertAmount(data.amount, subscriptionCurrency, wallet.currency)
      : null;
    const transactionCategoryId = isInitialPayment
      ? (data.categoryId || await getDefaultCategoryId(req.userId!))
      : null;

    const result = await prisma.$transaction(async (tx: any) => {
      // 1. Create the subscription
          const subscription = await tx.subscription.create({
        data: {
          name: data.name,
          amount: data.amount,
          currency: data.currency,
          frequency: data.frequency || SubscriptionFrequency.MONTHLY,
          status: data.status || SubscriptionStatus.ACTIVE,
          startDate,
          nextPaymentDate: nextPaymentDate,
          categoryId: data.categoryId,
          walletId: data.walletId,
          note: data.note,
          userId: req.userId!,
        },
      });
      
      // 2. If initial payment, create a transaction and then sync the date
      if (isInitialPayment && payment && transactionCategoryId) {
        const { convertedAmount, rate } = payment;

        const description = subscriptionCurrency !== wallet.currency
          ? `Subscription: ${data.name} (${data.amount} ${subscriptionCurrency} at rate ${rate.toFixed(2)})`
          : `Subscription: ${data.name}`;

        await tx.transaction.create({
          data: {
            walletId: data.walletId,
            categoryId: transactionCategoryId,
            subscriptionId: subscription.id,
            amount: convertedAmount,
            type: 'EXPENSE',
            description,
            date: startDate,
          }
        });

        // 3. Update wallet balance
        await tx.wallet.update({
          where: { id: data.walletId },
          data: { balance: { decrement: convertedAmount } }
        });
        
        // 4. Sync Next Payment Date based on the transaction we just created
        await recalculateSubscriptionNextPaymentDate(tx, subscription.id);
      }

      const refreshed = await tx.subscription.findUnique({ where: { id: subscription.id } });
      return refreshed;
    });

    res.status(201).json(result);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: error.issues });
    } else {
      console.error(error);
      res.status(500).json({ error: 'Failed to create subscription' });
    }
  }
};

export const updateSubscription = async (req: AuthRequest, res: Response) => {
  try {
    const id = String(req.params.id);
    const data = subscriptionSchema.partial().parse(req.body);
    
    const existing = await prisma.subscription.findUnique({ where: { id } });
    if (!existing || existing.userId !== req.userId) return res.status(404).json({ error: 'Not found' });

    if (data.walletId && data.walletId !== existing.walletId) {
      const wallet = await prisma.wallet.findUnique({ where: { id: data.walletId } });
      if (!wallet || wallet.userId !== req.userId) {
        return res.status(403).json({ error: 'Access denied to this wallet' });
      }
    }

    if (data.categoryId && data.categoryId !== existing.categoryId) {
      const category = await prisma.category.findUnique({ where: { id: data.categoryId } });
      if (!category || (category.userId !== req.userId && category.userId !== null)) {
        return res.status(403).json({ error: 'Access denied to this category' });
      }
    }

    let nextPaymentDate = existing.nextPaymentDate;
    
    // 1. If manual nextPaymentDate provided, prioritize it
    if (data.nextPaymentDate) {
        nextPaymentDate = new Date(data.nextPaymentDate);
    } 
    // 2. Otherwise, if frequency or startDate changed, recalculate
    else if (data.frequency || data.startDate) {
        const start = data.startDate ? new Date(data.startDate) : existing.startDate;
        const freq = data.frequency || existing.frequency;
        nextPaymentDate = calculateNextPaymentDate(start, freq);
    }
    // 3. If resuming an inactive subscription to ACTIVE and date is in the past, roll forward
    else if (data.status === SubscriptionStatus.ACTIVE && existing.status !== SubscriptionStatus.ACTIVE) {
        nextPaymentDate = calculateNextPaymentDate(existing.startDate, existing.frequency);
    }

    const updated = await prisma.subscription.update({
      where: { id },
      data: {
        ...data,
        startDate: data.startDate ? new Date(data.startDate) : undefined,
        nextPaymentDate,
      },
    });
    res.json(updated);
  } catch (error) {
    console.error('Error updating subscription:', error);
    res.status(500).json({ error: 'Failed to update subscription' });
  }
};

export const deleteSubscription = async (req: AuthRequest, res: Response) => {
  try {
    const id = String(req.params.id);
    const subscription = await prisma.subscription.findUnique({ where: { id } });
    if (!subscription || subscription.userId !== req.userId) return res.status(404).json({ error: 'Not found' });
    
    await prisma.subscription.delete({ where: { id } });
    res.json({ message: 'Deleted' });
  } catch (error) {
    res.status(500).json({ error: 'Failed' });
  }
};

export const paySubscription = async (req: AuthRequest, res: Response) => {
  try {
    const id = String(req.params.id);
    const subscription = await prisma.subscription.findUnique({ 
      where: { id },
      include: { wallet: true }
    });

    if (!subscription || subscription.userId !== req.userId) return res.status(404).json({ error: 'Not found' });
    if (!subscription.wallet || subscription.wallet.userId !== req.userId) return res.status(403).json({ error: 'Access denied to this wallet' });
    if (subscription.status !== SubscriptionStatus.ACTIVE) return res.status(400).json({ error: 'Subscription is not active' });

    // Convert before the transaction so no external call happens under DB locks.
    const { convertedAmount, rate } = await convertAmount(
      toNumber(subscription.amount),
      subscription.currency,
      subscription.wallet.currency
    );
    const description = subscription.currency !== subscription.wallet.currency
      ? `Subscription: ${subscription.name} (${subscription.amount} ${subscription.currency} at rate ${rate.toFixed(2)})`
      : `Subscription: ${subscription.name}`;
    const categoryId = subscription.categoryId || await getDefaultCategoryId(req.userId!);
    const paymentDate = new Date();

    const result = await prisma.$transaction(async (tx: any) => {
      // 1. Create Transaction
      await tx.transaction.create({
        data: {
          walletId: subscription.walletId,
          categoryId,
          subscriptionId: id,
          amount: convertedAmount,
          type: 'EXPENSE',
          description,
          date: paymentDate,
        }
      });

      // 2. Update Wallet Balance
      await tx.wallet.update({
        where: { id: subscription.walletId },
        data: { balance: { decrement: convertedAmount } }
      });

      // 3. Update Next Payment Date
      await recalculateSubscriptionNextPaymentDate(tx, id);
      const updated = await tx.subscription.findUnique({ where: { id } });

      return updated;
    });

    res.json(result);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to pay subscription' });
  }
};

async function getDefaultCategoryId(userId: string): Promise<string> {
    const category = await prisma.category.findFirst({
        where: { userId, type: 'EXPENSE' },
        orderBy: { createdAt: 'asc' }
    });
    return category?.id || '';
}

export async function recalculateSubscriptionNextPaymentDate(tx: any, subscriptionId: string) {
    const sub = await tx.subscription.findUnique({ where: { id: subscriptionId } });
    if (!sub) return;
    
    // Find the latest transaction for this subscription
    const latestTransaction = await tx.transaction.findFirst({
        where: { subscriptionId: subscriptionId },
        orderBy: { date: 'desc' }
    });
    
    let baseDate = sub.startDate;
    let inclusive = true;
    
    if (latestTransaction) {
        baseDate = latestTransaction.date;
        inclusive = false; // We want the next one after the latest payment
    }
    
    const nextDate = calculateNextPaymentDate(baseDate, sub.frequency, inclusive);
    return await tx.subscription.update({
        where: { id: subscriptionId },
        data: { nextPaymentDate: nextDate }
    });
}

export function calculateNextPaymentDate(startDate: Date, frequency: SubscriptionFrequency, inclusive = true): Date {
    const next = new Date(startDate);
    next.setHours(0, 0, 0, 0); // Normalize to start of day

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    
    // If inclusive is true, we want the FIRST date that is TODAY or in the FUTURE
    // If inclusive is false, we want the FIRST date that is STRICTLY in the FUTURE
    
    if (inclusive) {
        if (next >= today) return next;
    } else {
        if (next > today) return next;
    }

    while (inclusive ? next < today : next <= today) {
        switch (frequency) {
            case SubscriptionFrequency.DAILY:
                next.setDate(next.getDate() + 1);
                break;
            case SubscriptionFrequency.WEEKLY:
                next.setDate(next.getDate() + 7);
                break;
            case SubscriptionFrequency.MONTHLY:
                next.setMonth(next.getMonth() + 1);
                break;
            case SubscriptionFrequency.YEARLY:
                next.setFullYear(next.getFullYear() + 1);
                break;
        }
    }
    return next;
}
