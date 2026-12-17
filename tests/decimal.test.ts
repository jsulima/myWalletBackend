import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { decimalsToNumbers, toDecimal, toNumber } from '../src/utils/decimal';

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

describe('decimal helpers', () => {
  it('converts Prisma.Decimal, number, string and null to numbers', () => {
    expect(toNumber(new Prisma.Decimal('12.34'))).toBe(12.34);
    expect(toNumber(7)).toBe(7);
    expect(toNumber('0.5')).toBe(0.5);
    expect(toNumber(null)).toBe(0);
    expect(toNumber(undefined)).toBe(0);
  });

  it('keeps exact Prisma.Decimal inputs and wraps plain values', () => {
    const original = new Prisma.Decimal('1.005');
    expect(toDecimal(original)).toBe(original);
    expect(toDecimal(1.005)).toBeInstanceOf(Prisma.Decimal);
    expect(toDecimal('1.005').toString()).toBe('1.005');
  });

  it('serializes Decimals recursively to numbers but preserves Date objects', () => {
    const date = new Date('2026-12-16T00:00:00.000Z');
    const input = {
      balance: new Prisma.Decimal('100.10'),
      items: [{ rate: new Prisma.Decimal('40.12345678'), at: date }],
      plain: 'text',
    };

    const result = decimalsToNumbers(input);

    expect(result).toEqual({
      balance: 100.1,
      items: [{ rate: 40.12345678, at: date }],
      plain: 'text',
    });
    expect(result.items[0].at).toBe(date);
    expect(JSON.stringify(result)).toContain('"balance":100.1');
    expect(JSON.stringify(new Prisma.Decimal('100.10'))).toBe('"100.1"');
  });
});

describe('JSON response middleware', () => {
  it('turns Decimals into numbers in controller responses', async () => {
    vi.resetModules();
    vi.doMock('../src/utils/db', () => ({
      prisma: {
        credit: {
          findMany: vi.fn().mockResolvedValue([{
            id: 'c1',
            userId: 'u1',
            name: 'Loan',
            currency: 'USD',
            status: 'ACTIVE',
            totalAmount: new Prisma.Decimal('1000.00'),
            paidAmount: new Prisma.Decimal('250.00'),
            remainingAmount: new Prisma.Decimal('750.00'),
            monthlyPayment: new Prisma.Decimal('100.00'),
            commission: new Prisma.Decimal('12.50'),
            interestRate: new Prisma.Decimal('5.00'),
            dueDate: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          }]),
        },
      },
    }));

    const { decimalsToNumbers: convert } = await import('../src/utils/decimal');
    const { getCredits } = await import('../src/controllers/creditController');
    const res = mockRes();
    await getCredits({ userId: 'u1' } as never, res as never);

    expect(res.statusCode).toBe(200);
    const [credit] = convert(res.body) as Array<Record<string, unknown>>;
    expect(credit.totalAmount).toBe(1000);
    expect(credit.paidPercentage).toBe(25);
    expect(typeof credit.monthlyPayment).toBe('number');
  });
});

describe('credit analytics with Decimal fields', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('computes payoff months without TypeError and with correct numbers', async () => {
    vi.doMock('../src/utils/db', () => ({
      prisma: {
        credit: {
          findMany: vi.fn().mockResolvedValue([{
            id: 'c1', userId: 'u1', name: 'Loan', currency: 'USD', status: 'ACTIVE',
            totalAmount: new Prisma.Decimal('1000.00'),
            paidAmount: new Prisma.Decimal('250.00'),
            remainingAmount: new Prisma.Decimal('750.00'),
            monthlyPayment: new Prisma.Decimal('100.00'),
            commission: new Prisma.Decimal('12.50'),
            interestRate: new Prisma.Decimal('5.00'),
            dueDate: null, createdAt: new Date(), updatedAt: new Date(),
          }]),
        },
      },
    }));
    const { getCredits } = await import('../src/controllers/creditController');
    const res = mockRes();
    await getCredits({ userId: 'u1' } as never, res as never);
    const [credit] = res.body as Array<Record<string, unknown>>;

    expect(credit.paidPercentage).toBe(25);
    expect(credit.estimatedPayoffMonths).toBe(8);
    expect(credit.interestAmount).toBe(0);
  });
});
