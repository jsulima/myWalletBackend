import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER_WALLET = '22222222-2222-4222-8222-222222222222';
const OTHER_CATEGORY = '33333333-3333-4333-8333-333333333333';
const PERIOD = '44444444-4444-4444-8444-444444444444';
const CREDIT = '55555555-5555-4555-8555-555555555555';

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
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

function mockCurrency(overrides: Record<string, unknown> = {}) {
  vi.doMock('../src/services/currencyService', () => ({
    convertAmount: vi.fn().mockResolvedValue({ convertedAmount: 100, rate: 1 }),
    getUSDRatesMap: vi.fn().mockResolvedValue({ USD: 1, EUR: 1.1, UAH: 1 / 40 }),
    ...overrides,
  }));
}

describe('subscription ownership checks', () => {
  it('rejects creating a subscription for another user\'s wallet', async () => {
    const $transaction = vi.fn();
    vi.doMock('../src/utils/db', () => ({
      prisma: {
        wallet: { findUnique: vi.fn().mockResolvedValue({ id: OTHER_WALLET, userId: 'other' }) },
        $transaction,
      },
    }));
    mockCurrency();
    const { createSubscription } = await import('../src/controllers/subscriptionController');
    const res = mockRes();

    await createSubscription({ userId: USER, body: { name: 'Netflix', amount: 10, walletId: OTHER_WALLET } } as never, res as never);

    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({ error: 'Access denied to this wallet' });
    expect($transaction).not.toHaveBeenCalled();
  });

  it('rejects creating a subscription for another user\'s category', async () => {
    const $transaction = vi.fn();
    vi.doMock('../src/utils/db', () => ({
      prisma: {
        wallet: { findUnique: vi.fn().mockResolvedValue({ id: OTHER_WALLET, userId: USER, currency: 'USD' }) },
        category: { findUnique: vi.fn().mockResolvedValue({ id: OTHER_CATEGORY, userId: 'other' }) },
        $transaction,
      },
    }));
    mockCurrency();
    const { createSubscription } = await import('../src/controllers/subscriptionController');
    const res = mockRes();

    await createSubscription({
      userId: USER,
      body: { name: 'Netflix', amount: 10, walletId: OTHER_WALLET, categoryId: OTHER_CATEGORY },
    } as never, res as never);

    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({ error: 'Access denied to this category' });
    expect($transaction).not.toHaveBeenCalled();
  });

  it('rejects paying a subscription whose wallet belongs to another user', async () => {
    const $transaction = vi.fn();
    vi.doMock('../src/utils/db', () => ({
      prisma: {
        subscription: {
          findUnique: vi.fn().mockResolvedValue({
            id: 's1', userId: USER, walletId: OTHER_WALLET, status: 'ACTIVE',
          }),
        },
        $transaction,
      },
    }));
    mockCurrency();
    const { paySubscription } = await import('../src/controllers/subscriptionController');
    const res = mockRes();

    await paySubscription({ userId: USER, params: { id: 's1' } } as never, res as never);

    expect(res.statusCode).toBe(403);
    expect($transaction).not.toHaveBeenCalled();
  });

  it('converts a Prisma.Decimal amount before paying a subscription', async () => {
    const convertAmount = vi.fn().mockResolvedValue({ convertedAmount: 42, rate: 4.2 });
    const $transaction = vi.fn().mockImplementation(async (fn) => fn({
      transaction: {
        create: vi.fn().mockResolvedValue({}),
        findFirst: vi.fn().mockResolvedValue(null),
      },
      wallet: { update: vi.fn().mockResolvedValue({}) },
      subscription: {
        findUnique: vi.fn().mockResolvedValue({
          id: 's1', startDate: new Date(), frequency: 'MONTHLY',
        }),
        update: vi.fn().mockResolvedValue({ id: 's1' }),
      },
    }));
    vi.doMock('../src/utils/db', () => ({
      prisma: {
        subscription: {
          findUnique: vi.fn().mockResolvedValue({
            id: 's1', userId: USER, walletId: OTHER_WALLET, status: 'ACTIVE',
            amount: new Prisma.Decimal('10.00'), currency: 'EUR', categoryId: OTHER_CATEGORY,
            wallet: { userId: USER, currency: 'USD' },
          }),
        },
        category: { findUnique: vi.fn().mockResolvedValue({ id: OTHER_CATEGORY, userId: null }) },
        $transaction,
      },
    }));
    mockCurrency({ convertAmount });
    const { paySubscription } = await import('../src/controllers/subscriptionController');
    const res = mockRes();

    await paySubscription({ userId: USER, params: { id: 's1' } } as never, res as never);

    expect(convertAmount).toHaveBeenCalledWith(10, 'EUR', 'USD');
    expect(res.statusCode).toBe(200);
  });
});

describe('budget ownership checks', () => {
  it('rejects a budget for a category owned by another user', async () => {
    const create = vi.fn();
    vi.doMock('../src/utils/db', () => ({
      prisma: {
        category: { findUnique: vi.fn().mockResolvedValue({ id: OTHER_CATEGORY, userId: 'other' }) },
        budget: { create },
      },
    }));
    const { createBudget } = await import('../src/controllers/budgetController');
    const res = mockRes();

    await createBudget({
      userId: USER,
      body: {
        categoryId: OTHER_CATEGORY, limit: 100,
        startDate: '2026-12-01T00:00:00.000Z', endDate: '2026-12-31T00:00:00.000Z',
      },
    } as never, res as never);

    expect(res.statusCode).toBe(403);
    expect(create).not.toHaveBeenCalled();
  });

  it('allows a shared system category when creating a budget', async () => {
    const create = vi.fn().mockResolvedValue({ id: 'b1' });
    vi.doMock('../src/utils/db', () => ({
      prisma: {
        category: { findUnique: vi.fn().mockResolvedValue({ id: OTHER_CATEGORY, userId: null }) },
        budget: { create },
      },
    }));
    const { createBudget } = await import('../src/controllers/budgetController');
    const res = mockRes();

    await createBudget({
      userId: USER,
      body: {
        categoryId: OTHER_CATEGORY, limit: 100,
        startDate: '2026-12-01T00:00:00.000Z', endDate: '2026-12-31T00:00:00.000Z',
      },
    } as never, res as never);

    expect(res.statusCode).toBe(201);
    expect(create).toHaveBeenCalled();
  });

  it('rejects a budget period owned by another user', async () => {
    const create = vi.fn();
    vi.doMock('../src/utils/db', () => ({
      prisma: {
        category: { findUnique: vi.fn().mockResolvedValue({ id: OTHER_CATEGORY, userId: USER }) },
        budgetPeriod: { findUnique: vi.fn().mockResolvedValue({ id: PERIOD, userId: 'other' }) },
        budget: { create },
      },
    }));
    const { createBudget } = await import('../src/controllers/budgetController');
    const res = mockRes();

    await createBudget({
      userId: USER,
      body: {
        categoryId: OTHER_CATEGORY, limit: 100, periodId: PERIOD,
        startDate: '2026-12-01T00:00:00.000Z', endDate: '2026-12-31T00:00:00.000Z',
      },
    } as never, res as never);

    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({ error: 'Access denied to this budget period' });
    expect(create).not.toHaveBeenCalled();
  });

  it('rejects updating another user\'s budget', async () => {
    const update = vi.fn();
    vi.doMock('../src/utils/db', () => ({
      prisma: {
        budget: {
          findUnique: vi.fn().mockResolvedValue({ id: 'b1', userId: 'other' }),
          update,
        },
      },
    }));
    const { updateBudget } = await import('../src/controllers/budgetController');
    const res = mockRes();

    await updateBudget({ userId: USER, params: { id: 'b1' }, body: { limit: 200 } } as never, res as never);

    expect(res.statusCode).toBe(404);
    expect(update).not.toHaveBeenCalled();
  });
});

describe('payCredit', () => {
  it('returns 400 for invalid input', async () => {
    vi.doMock('../src/utils/db', () => ({ prisma: {} }));
    mockCurrency();
    const { payCredit } = await import('../src/controllers/creditController');
    const res = mockRes();

    await payCredit({ userId: USER, params: { id: CREDIT }, body: { amount: -1 } } as never, res as never);

    expect(res.statusCode).toBe(400);
  });

  it('returns 500 with a generic message when conversion throws a non-Zod error', async () => {
    vi.doMock('../src/utils/db', () => ({
      prisma: {
        credit: { findUnique: vi.fn().mockResolvedValue({ id: CREDIT, userId: USER, currency: 'USD', name: 'Loan' }) },
        wallet: { findUnique: vi.fn().mockResolvedValue({ id: OTHER_WALLET, userId: USER, currency: 'UAH' }) },
        category: { findUnique: vi.fn().mockResolvedValue({ id: OTHER_CATEGORY, userId: null }) },
        $transaction: vi.fn(),
      },
    }));
    mockCurrency({ convertAmount: vi.fn().mockRejectedValue(new Error('provider down')) });
    const { payCredit } = await import('../src/controllers/creditController');
    const res = mockRes();

    await payCredit({
      userId: USER,
      params: { id: CREDIT },
      body: { walletId: OTHER_WALLET, categoryId: OTHER_CATEGORY, amount: 10 },
    } as never, res as never);

    expect(res.statusCode).toBe(500);
    expect(res.body).toEqual({ error: 'Failed to process credit payment' });
    expect(console.error).toHaveBeenCalledWith('Pay Credit Error:', expect.any(Error));
  });

  it('rejects paying a credit that belongs to another user', async () => {
    vi.doMock('../src/utils/db', () => ({
      prisma: { credit: { findUnique: vi.fn().mockResolvedValue({ id: CREDIT, userId: 'other' }) } },
    }));
    mockCurrency();
    const { payCredit } = await import('../src/controllers/creditController');
    const res = mockRes();

    await payCredit({
      userId: USER,
      params: { id: CREDIT },
      body: { walletId: OTHER_WALLET, categoryId: OTHER_CATEGORY, amount: 10 },
    } as never, res as never);

    expect(res.statusCode).toBe(404);
  });
});
