import { Response } from 'express';
import { prisma } from '../utils/db';
import { z } from 'zod';
import { AuthRequest } from '../middlewares/authMiddleware';
import { getUSDRatesMap } from '../services/currencyService';
import { toNumber } from '../utils/decimal';

const budgetPeriodSchema = z.object({
  name: z.string().min(1).max(100),
  startDate: z.string().datetime(),
  endDate: z.string().datetime(),
  status: z.enum(['DRAFT', 'ACTIVE', 'FINISHED']).optional(),
});

const updateBudgetPeriodSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  startDate: z.string().datetime().optional(),
  endDate: z.string().datetime().optional(),
  status: z.enum(['DRAFT', 'ACTIVE', 'FINISHED']).optional(),
});

export const getBudgetPeriods = async (req: AuthRequest, res: Response) => {
  try {
    const periods = await prisma.budgetPeriod.findMany({
      where: { userId: req.userId },
      include: { 
        budgets: {
          include: { category: true }
        }
      },
      orderBy: { startDate: 'desc' },
    });
    res.json(periods);
  } catch (error) {
    console.error('Get Budget Periods Error:', error);
    res.status(500).json({ error: 'Failed to fetch budget periods' });
  }
};

export const createBudgetPeriod = async (req: AuthRequest, res: Response) => {
  try {
    const data = budgetPeriodSchema.parse(req.body);
    const period = await prisma.budgetPeriod.create({
      data: {
        name: data.name,
        startDate: new Date(data.startDate),
        endDate: new Date(data.endDate),
        status: data.status || 'DRAFT',
        userId: req.userId!,
      },
    });
    res.status(201).json(period);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: error.issues });
    } else {
      console.error('Create Budget Period Error:', error);
      res.status(500).json({ error: 'Failed to create budget period' });
    }
  }
};

export const updateBudgetPeriod = async (req: AuthRequest, res: Response) => {
  try {
    const id = String(req.params.id);
    const data = updateBudgetPeriodSchema.parse(req.body);

    const period = await prisma.budgetPeriod.findUnique({ where: { id } });
    if (!period || period.userId !== req.userId) {
      res.status(404).json({ error: 'Budget period not found' });
      return;
    }

    const parsedStartDate = data.startDate ? new Date(data.startDate) : undefined;
    const parsedEndDate = data.endDate ? new Date(data.endDate) : undefined;

    const budgetSyncData: {
      startDate?: Date;
      endDate?: Date;
      status?: 'DRAFT' | 'ACTIVE' | 'FINISHED';
    } = {};

    if (parsedStartDate) budgetSyncData.startDate = parsedStartDate;
    if (parsedEndDate) budgetSyncData.endDate = parsedEndDate;
    if (data.status) budgetSyncData.status = data.status;

    const updatedPeriod = await prisma.$transaction(async (tx) => {
      if (Object.keys(budgetSyncData).length > 0) {
        await tx.budget.updateMany({
          where: { periodId: id },
          data: budgetSyncData,
        });
      }

      return tx.budgetPeriod.update({
        where: { id },
        data: {
          name: data.name,
          startDate: parsedStartDate,
          endDate: parsedEndDate,
          status: data.status,
        },
        include: {
          budgets: {
            include: { category: true },
          },
        },
      });
    });

    res.json(updatedPeriod);
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: error.issues });
    } else {
      console.error('Update Budget Period Error:', error);
      res.status(500).json({ error: 'Failed to update budget period' });
    }
  }
};

export const deleteBudgetPeriod = async (req: AuthRequest, res: Response) => {
  try {
    const id = String(req.params.id);
    const period = await prisma.budgetPeriod.findUnique({ where: { id } });
    if (!period || period.userId !== req.userId) {
      res.status(404).json({ error: 'Budget period not found' });
      return;
    }
    await prisma.budgetPeriod.delete({ where: { id } });
    res.json({ message: 'Budget period deleted' });
  } catch (error) {
    console.error('Delete Budget Period Error:', error);
    res.status(500).json({ error: 'Failed to delete budget period' });
  }
};

export const getPeriodAnalytics = async (req: AuthRequest, res: Response) => {
  try {
    const id = String(req.params.id);
    const period = await prisma.budgetPeriod.findUnique({
      where: { id },
      include: { 
        budgets: {
          include: { category: true }
        }
      }
    });

    if (!period || period.userId !== req.userId) {
      res.status(404).json({ error: 'Budget period not found' });
      return;
    }

    // 0. Fetch Rates for USD conversion
    const ratesMap = await getUSDRatesMap();

    // 1. Get all transactions for the period
    const transactions = await (prisma.transaction.findMany({
      where: {
        wallet: { userId: req.userId },
        date: {
          gte: period.startDate,
          lte: period.endDate,
        },
        type: 'EXPENSE',
      },
      include: { category: true, wallet: true },
      orderBy: { date: 'asc' }
    }) as Promise<any[]>);

    // 1.1 Get all income transactions for the period
    const incomeTransactions = await (prisma.transaction.findMany({
      where: {
        wallet: { userId: req.userId },
        date: {
          gte: period.startDate,
          lte: period.endDate,
        },
        type: 'INCOME',
      },
      include: { wallet: true },
    }) as Promise<any[]>);

    const totalIncome = incomeTransactions.reduce((sum, t) => {
      const rate = ratesMap[t.wallet.currency] || 1;
      return sum + (toNumber(t.amount) * rate);
    }, 0);

    // 2. Calculate Category analytics in USD
    const budgets = (period as any).budgets || [];
    const categoryAnalytics = budgets.map((budget: any) => {
      const spentUSD = transactions
        .filter((t: any) => t.categoryId === budget.categoryId)
        .reduce((sum: number, t: any) => {
          const rate = ratesMap[t.wallet.currency] || 1;
          return sum + (toNumber(t.amount) * rate);
        }, 0);

      const limitUSD = toNumber(budget.limit) * (ratesMap[budget.currency] || 1);

      return {
        categoryId: budget.categoryId,
        categoryName: budget.category.name,
        color: budget.category.color,
        limit: limitUSD,
        spent: spentUSD,
        currency: 'USD',
        percentage: limitUSD > 0 ? (spentUSD / limitUSD) * 100 : 0,
      };
    });

    const totalLimit = categoryAnalytics.reduce((sum: number, b: any) => sum + b.limit, 0);
    const totalSpent = categoryAnalytics.reduce((sum: number, a: any) => sum + a.spent, 0);

    // 3. Daily Spending Dynamics in USD
    const dailySpendingMap: Record<string, any> = {};
    let cumulative = 0;
    
    // Initialize map with all days in period
    const start = new Date(period.startDate);
    const end = new Date(period.endDate);
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      dailySpendingMap[d.toISOString().split('T')[0]] = { total: 0 };
    }

    transactions.forEach(t => {
      const day = new Date(t.date).toISOString().split('T')[0];
      if (dailySpendingMap[day] !== undefined) {
        const rate = ratesMap[t.wallet.currency] || 1;
        const amountUSD = toNumber(t.amount) * rate;
        dailySpendingMap[day].total += amountUSD;
        
        const catId = t.categoryId;
        if (!dailySpendingMap[day][catId]) {
          dailySpendingMap[day][catId] = 0;
        }
        dailySpendingMap[day][catId] += amountUSD;
      }
    });

    const dailySpending = Object.entries(dailySpendingMap).map(([date, data]) => {
      cumulative += data.total;
      return { 
        date, 
        amount: data.total, 
        cumulative,
        ...data 
      };
    });

    // 4. Historical Intelligence (Period-over-Period) in USD
    const previousPeriod = await prisma.budgetPeriod.findFirst({
      where: {
        userId: req.userId,
        status: 'FINISHED',
        endDate: { lt: period.startDate }
      },
      orderBy: { endDate: 'desc' },
      include: { 
        budgets: true
      }
    });

    let previousPeriodSummary = null;
    let prevTransactions: any[] | null = null;
    if (previousPeriod) {
      // Fetch previous period transactions to convert to USD
      prevTransactions = await (prisma.transaction.findMany({
        where: {
          wallet: { userId: req.userId },
          date: {
            gte: previousPeriod.startDate,
            lte: previousPeriod.endDate,
          },
          type: 'EXPENSE',
        },
        include: { wallet: true }
      }) as Promise<any[]>);

      const prevSpentUSD = prevTransactions.reduce((sum, t) => {
        const rate = ratesMap[t.wallet.currency] || 1;
        return sum + (toNumber(t.amount) * rate);
      }, 0);

      const prevLimitUSD = previousPeriod.budgets.reduce((sum, b) => {
        const rate = ratesMap[b.currency] || 1;
        return sum + (toNumber(b.limit) * rate);
      }, 0);

      previousPeriodSummary = {
        id: previousPeriod.id,
        name: previousPeriod.name,
        totalSpent: prevSpentUSD,
        totalLimit: prevLimitUSD
      };
    }

    // Planned Expenses Analytics
    const allPlannedExpenses = await prisma.plannedExpense.findMany({
      where: { userId: req.userId },
    });

    const plannedExpensesAnalytics = allPlannedExpenses.map(pe => {
      // Find transactions in CURRENT period
      const currentTransactions = transactions.filter(t => t.plannedExpenseId === pe.id);
      const currentSpent = currentTransactions.reduce((sum, t) => {
        const rate = ratesMap[t.wallet.currency] || 1;
        return sum + (toNumber(t.amount) * rate);
      }, 0);

      // Find transactions in PREVIOUS period (if any)
      let prevSpent = null;
      let prevCount = null;
      if (previousPeriodSummary && prevTransactions) {
        const pTx = prevTransactions.filter(t => t.plannedExpenseId === pe.id);
        prevCount = pTx.length;
        prevSpent = pTx.reduce((sum, t) => {
          const rate = ratesMap[t.wallet.currency] || 1;
          return sum + (toNumber(t.amount) * rate);
        }, 0);
      }

      return {
        id: pe.id,
        name: pe.name,
        expectedAmountUSD: toNumber(pe.expectedAmount) * (ratesMap[pe.currency] || 1),
        currentSpent,
        currentCount: currentTransactions.length,
        prevSpent,
        prevCount,
      };
    }).filter(p => p.currentCount > 0 || (p.prevCount && p.prevCount > 0));

    // 5. Deep Dives (Top Hits) in USD
    const topTransactions = transactions
      .map(t => {
        const rate = ratesMap[t.wallet.currency] || 1;
        return {
          id: t.id,
          description: t.description || t.category.name,
          amount: toNumber(t.amount) * rate,
          originalAmount: toNumber(t.amount),
          originalCurrency: t.wallet.currency,
          date: t.date,
          categoryName: t.category.name,
          isFixed: !!(t.subscriptionId || t.creditId)
        };
      })
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 5);

    const fixedSpent = transactions
      .filter(t => t.subscriptionId || t.creditId)
      .reduce((sum, t) => {
        const rate = ratesMap[t.wallet.currency] || 1;
        return sum + (toNumber(t.amount) * rate);
      }, 0);

    res.json({
      periodName: period.name,
      startDate: period.startDate,
      endDate: period.endDate,
      totalLimit: totalLimit || 0,
      totalSpent: totalSpent || 0,
      totalIncome: totalIncome || 0,
      currency: 'USD',
      categories: categoryAnalytics || [],
      dailySpending: dailySpending || [],
      previousPeriodSummary: previousPeriodSummary || null,
      topTransactions: topTransactions || [],
      plannedExpenses: plannedExpensesAnalytics || [],
      composition: {
        fixed: fixedSpent || 0,
        variable: (totalSpent || 0) - (fixedSpent || 0)
      }
    });
  } catch (error) {
    console.error('Get Period Analytics Error:', error);
    res.status(500).json({ error: 'Failed to fetch period analytics' });
  }
};

export const cloneBudgetPeriod = async (req: AuthRequest, res: Response) => {
  try {
    const id = String(req.params.id);
    const originalPeriod = await prisma.budgetPeriod.findUnique({
      where: { id },
      include: { budgets: true }
    }) as (any & { budgets: any[] });

    if (!originalPeriod || originalPeriod.userId !== req.userId) {
      res.status(404).json({ error: 'Budget period not found' });
      return;
    }

    // Determine the next cycle dates (e.g., next 30 days)
    const nextStart = new Date(originalPeriod.endDate);
    nextStart.setDate(nextStart.getDate() + 1);
    nextStart.setHours(0, 0, 0, 0);

    const nextEnd = new Date(nextStart);
    nextEnd.setDate(nextEnd.getDate() + 30);
    nextEnd.setHours(23, 59, 59, 999);

    const result = await prisma.$transaction(async (tx: any) => {
      // 1. Create the new period
      const newPeriod = await tx.budgetPeriod.create({
        data: {
          name: `Draft: ${originalPeriod.name}`,
          startDate: nextStart,
          endDate: nextEnd,
          status: 'DRAFT',
          userId: req.userId!,
        },
      });

      // 2. Clone all budgets
      if (originalPeriod.budgets && originalPeriod.budgets.length > 0) {
        await tx.budget.createMany({
          data: originalPeriod.budgets.map((b: any) => ({
            userId: req.userId!,
            categoryId: b.categoryId,
            limit: b.limit,
            startDate: nextStart,
            endDate: nextEnd,
            status: 'DRAFT',
            note: b.note,
            currency: b.currency,
            periodId: newPeriod.id
          }))
        });
      }

      return newPeriod;
    });

    res.status(201).json(result);
  } catch (error) {
    console.error('Clone Budget Period Error:', error);
    res.status(500).json({ error: 'Failed to clone budget period' });
  }
};
