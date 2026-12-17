import { Prisma } from '@prisma/client';

export type DecimalInput = Prisma.Decimal | number | string | null | undefined;

/** Read a Prisma Decimal (or plain value) as a JS number for arithmetic/analytics. */
export function toNumber(value: DecimalInput): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'number') return value;
  if (value instanceof Prisma.Decimal) return value.toNumber();
  return Number(value);
}

/** Pass a value to Prisma as an exact Decimal (Decimal inputs are kept as-is). */
export function toDecimal(value: Prisma.Decimal | number | string): Prisma.Decimal {
  return value instanceof Prisma.Decimal ? value : new Prisma.Decimal(value);
}

/** Deep-convert Prisma Decimals to numbers so the JSON API contract stays unchanged. */
export function decimalsToNumbers<T>(value: T): T {
  if (value instanceof Prisma.Decimal) return value.toNumber() as T;
  if (Array.isArray(value)) return value.map(decimalsToNumbers) as T;
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      result[key] = decimalsToNumbers(item);
    }
    return result as T;
  }
  return value;
}
