import rateLimit from 'express-rate-limit';

const WINDOW_MS = 15 * 60 * 1000;

function envLimit(name: string, fallback: number): number {
  const parsed = Number(process.env[name]);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

const message = { error: 'Too many requests, please try again later.' };

const baseOptions = {
  windowMs: WINDOW_MS,
  standardHeaders: 'draft-7' as const,
  legacyHeaders: false,
  message,
};

export const globalLimiter = rateLimit({
  ...baseOptions,
  limit: envLimit('RATE_LIMIT_GLOBAL', 1000),
});

export const authLimiter = rateLimit({
  ...baseOptions,
  limit: envLimit('RATE_LIMIT_AUTH', 10),
});

export const refreshLimiter = rateLimit({
  ...baseOptions,
  limit: envLimit('RATE_LIMIT_REFRESH', 30),
});

export const paymentsLimiter = rateLimit({
  ...baseOptions,
  limit: envLimit('RATE_LIMIT_PAYMENTS', 60),
});
