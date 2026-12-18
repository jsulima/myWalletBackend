import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';

const USER = '11111111-1111-4111-8111-111111111111';
const CATEGORY = '33333333-3333-4333-8333-333333333333';

function mockRes() {
  return {
    statusCode: 200,
    body: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: unknown) {
      this.body = body;
      return this;
    },
  };
}

beforeEach(() => {
  vi.resetModules();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

function mockRates() {
  vi.doMock('../src/services/currencyService', () => ({
    getUSDRatesMap: vi.fn().mockResolvedValue({ USD: 1, EUR: 2 }),
    convertAmount: vi.fn(),
  }));
}

describe('wallet summary with Decimal balances', () => {
  it('sums balances as numbers after converting currency', async () => {
    vi.doMock('../src/utils/db', () => ({
      prisma: {
        wallet: {
          findMany: vi.fn().mockResolvedValue([
            { balance: new Prisma.Decimal('100.50'), currency: 'USD' },
            { balance: new Prisma.Decimal('10.00'), currency: 'EUR' },
          ]),
        },
      },
    }));
    mockRates();
    const { getWalletsSummary } = await import('../src/controllers/walletController');
    const res = mockRes();

    await getWalletsSummary({ userId: USER } as never, res as never);

    expect(res.statusCode).toBe(200);
    expect((res.body as { totalBalanceUSD: number }).totalBalanceUSD).toBeCloseTo(120.5, 8);
  });
});

describe('budget analytics with Decimal amounts', () => {
  it('computes limit and spent in USD without TypeError', async () => {
    vi.doMock('../src/utils/db', () => ({
      prisma: {
        category: {
          findUnique: vi.fn().mockResolvedValue({ id: CATEGORY, name: 'Food', userId: USER, color: '#fff' }),
        },
        budget: {
          findMany: vi.fn().mockResolvedValue([{
            id: 'b1', limit: new Prisma.Decimal('200.00'), currency: 'EUR',
            startDate: new Date('2026-12-01T00:00:00.000Z'),
            endDate: new Date('2026-12-31T00:00:00.000Z'),
            status: 'ACTIVE', period: null,
          }]),
        },
        transaction: {
          findMany: vi.fn().mockResolvedValue([
            { amount: new Prisma.Decimal('50.00'), wallet: { currency: 'USD' }, date: new Date('2026-12-10T00:00:00.000Z') },
            { amount: new Prisma.Decimal('25.50'), wallet: { currency: 'USD' }, date: new Date('2026-12-20T00:00:00.000Z') },
          ]),
        },
      },
    }));
    mockRates();
    const { getCategoryAnalytics } = await import('../src/controllers/budgetController');
    const res = mockRes();

    await getCategoryAnalytics({ userId: USER, params: { categoryId: CATEGORY } } as never, res as never);

    expect(res.statusCode).toBe(200);
    const point = (res.body as { dataPoints: Array<Record<string, number>> }).dataPoints[0];
    expect(point.limitUSD).toBe(400);
    expect(point.spentUSD).toBe(75.5);
    expect(point.transactionCount).toBe(2);
    expect(point.percentage).toBe(19);
  });

  it('hides another user\'s category behind a 404', async () => {
    const findBudgets = vi.fn();
    vi.doMock('../src/utils/db', () => ({
      prisma: {
        category: {
          findUnique: vi.fn().mockResolvedValue({ id: CATEGORY, name: 'Secret', userId: 'other', color: '#000' }),
        },
        budget: { findMany: findBudgets },
      },
    }));
    const { getCategoryAnalytics } = await import('../src/controllers/budgetController');
    const res = mockRes();

    await getCategoryAnalytics({ userId: USER, params: { categoryId: CATEGORY } } as never, res as never);

    expect(res.statusCode).toBe(404);
    expect(res.body).toEqual({ error: 'Category not found' });
    expect(findBudgets).not.toHaveBeenCalled();
  });

  it('allows analytics for a shared system category', async () => {
    vi.doMock('../src/utils/db', () => ({
      prisma: {
        category: {
          findUnique: vi.fn().mockResolvedValue({ id: CATEGORY, name: 'Food', userId: null, color: '#fff' }),
        },
        budget: { findMany: vi.fn().mockResolvedValue([]) },
      },
    }));
    const { getCategoryAnalytics } = await import('../src/controllers/budgetController');
    const res = mockRes();

    await getCategoryAnalytics({ userId: USER, params: { categoryId: CATEGORY } } as never, res as never);

    expect(res.statusCode).toBe(200);
    expect((res.body as { dataPoints: unknown[] }).dataPoints).toEqual([]);
  });
});

describe('period analytics with Decimal amounts', () => {
  it('returns 200 and USD totals for a period containing Decimals', async () => {
    vi.doMock('../src/utils/db', () => ({
      prisma: {
        budgetPeriod: {
          findUnique: vi.fn().mockResolvedValue({
            id: 'p1', userId: USER, name: 'December',
            startDate: new Date('2026-12-01T00:00:00.000Z'),
            endDate: new Date('2026-12-31T00:00:00.000Z'),
            budgets: [{
              id: 'b1', categoryId: CATEGORY, limit: new Prisma.Decimal('200.00'),
              currency: 'EUR', category: { name: 'Food', color: '#fff' },
            }],
          }),
          findFirst: vi.fn().mockResolvedValue(null),
        },
        transaction: {
          findMany: vi.fn().mockImplementation(async ({ where }: { where: { type: string } }) =>
            where.type === 'INCOME' ? [] : [{
              id: 't1', categoryId: CATEGORY, amount: new Prisma.Decimal('50.00'), date: new Date('2026-12-10T00:00:00.000Z'),
              category: { name: 'Food' }, wallet: { currency: 'USD' },
              plannedExpenseId: null, subscriptionId: null, creditId: null,
            }]
          ),
        },
        plannedExpense: { findMany: vi.fn().mockResolvedValue([]) },
      },
    }));
    mockRates();
    const { getPeriodAnalytics } = await import('../src/controllers/budgetPeriodController');
    const res = mockRes();

    await getPeriodAnalytics({ userId: USER, params: { id: 'p1' } } as never, res as never);

    expect(res.statusCode).toBe(200);
    const body = res.body as { totalSpent: number; totalLimit: number; categories: Array<{ spent: number; limit: number }> };
    expect(body.totalSpent).toBe(50);
    expect(body.totalLimit).toBe(400);
    expect(body.categories[0].spent).toBe(50);
    expect(body.categories[0].limit).toBe(400);
  });
});

describe('getJwtSecret', () => {
  it('throws when JWT_SECRET is missing and returns it when set', async () => {
    const original = process.env.JWT_SECRET;
    try {
      delete process.env.JWT_SECRET;
      const { getJwtSecret } = await import('../src/utils/jwt');
      expect(() => getJwtSecret()).toThrow('JWT_SECRET is not set');

      process.env.JWT_SECRET = 'test-secret';
      expect(getJwtSecret()).toBe('test-secret');
    } finally {
      if (original === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = original;
    }
  });
});
