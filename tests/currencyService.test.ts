import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';

beforeEach(() => {
  vi.resetModules();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

function useMockDb(options: { rows?: unknown[]; findManyError?: Error } = {}) {
  const upsert = vi.fn().mockResolvedValue({});
  const $transaction = vi.fn().mockImplementation(async (items: unknown[]) => Promise.all(items));
  vi.doMock('../src/utils/db', () => ({
    prisma: {
      currencyRate: {
        findMany: vi.fn().mockImplementation(async () => {
          if (options.findManyError) throw options.findManyError;
          return options.rows ?? [];
        }),
        upsert,
      },
      $transaction,
    },
  }));
  return { upsert, $transaction };
}

function useAxios(get: ReturnType<typeof vi.fn>) {
  vi.doMock('axios', () => ({ default: { get } }));
}

describe('currencyService', () => {
  it('reads persisted Decimal rates as numbers and skips HTTP while rates are fresh', async () => {
    const get = vi.fn().mockRejectedValue(new Error('must not be called'));
    useAxios(get);
    const now = new Date();
    useMockDb({
      rows: [
        { from: 'USD', to: 'UAH', rate: new Prisma.Decimal('40.12345678'), fetchedAt: now },
        { from: 'UAH', to: 'USD', rate: new Prisma.Decimal('0.02492306'), fetchedAt: now },
      ],
    });

    const { getRateSnapshot } = await import('../src/services/currencyService');
    const snapshot = await getRateSnapshot();

    expect(snapshot.source).toBe('monobank');
    expect(snapshot.rates[0]).toEqual({ from: 'USD', to: 'UAH', rate: 40.12345678 });
    expect(snapshot.rates.every((r) => typeof r.rate === 'number')).toBe(true);
    expect(get).not.toHaveBeenCalled();
  });

  it('uses Monobank mid-market rates and persists them', async () => {
    const get = vi.fn().mockResolvedValue({
      data: [{ currencyCodeA: 840, currencyCodeB: 980, rateSell: 41, rateBuy: 39 }],
    });
    useAxios(get);
    const { upsert, $transaction } = useMockDb();

    const { refreshCurrencyRates } = await import('../src/services/currencyService');
    const snapshot = await refreshCurrencyRates();

    expect(snapshot.source).toBe('monobank');
    expect(snapshot.rates).toEqual([
      { from: 'USD', to: 'UAH', rate: 40 },
      { from: 'UAH', to: 'USD', rate: 0.025 },
    ]);
    expect($transaction).toHaveBeenCalledTimes(1);
    expect(upsert).toHaveBeenCalledTimes(2);
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { from_to: { from: 'USD', to: 'UAH' } },
      create: expect.objectContaining({ rate: 40 }),
    }));
  });

  it('falls back to hardcoded rates when provider and DB both fail', async () => {
    useAxios(vi.fn().mockRejectedValue(new Error('offline')));
    useMockDb({ findManyError: new Error('table missing') });

    const { getRateSnapshot } = await import('../src/services/currencyService');
    const snapshot = await getRateSnapshot();

    expect(snapshot.source).toBe('fallback');
    expect(snapshot.rates).toContainEqual({ from: 'USD', to: 'UAH', rate: 40 });
  });

  it('converts through a UAH pivot when there is no direct pair', async () => {
    useAxios(vi.fn().mockRejectedValue(new Error('offline')));
    const now = new Date();
    useMockDb({
      rows: [
        { from: 'USD', to: 'UAH', rate: new Prisma.Decimal('40'), fetchedAt: now },
        { from: 'EUR', to: 'UAH', rate: new Prisma.Decimal('50'), fetchedAt: now },
      ],
    });

    const { convertAmount } = await import('../src/services/currencyService');
    const result = await convertAmount(100, 'EUR', 'USD');

    expect(result.rate).toBeCloseTo(1.25, 8);
    expect(result.convertedAmount).toBeCloseTo(125, 8);
  });

  it('derives indirect USD rates for analytics', async () => {
    useAxios(vi.fn().mockRejectedValue(new Error('offline')));
    const now = new Date();
    useMockDb({
      rows: [
        { from: 'USD', to: 'UAH', rate: new Prisma.Decimal('40'), fetchedAt: now },
        { from: 'EUR', to: 'UAH', rate: new Prisma.Decimal('50'), fetchedAt: now },
      ],
    });

    const { getUSDRatesMap } = await import('../src/services/currencyService');
    const map = await getUSDRatesMap();

    expect(map.USD).toBe(1);
    expect(map.UAH).toBeCloseTo(1 / 40, 8);
    expect(map.EUR).toBeCloseTo(1.25, 8);
  });
});
