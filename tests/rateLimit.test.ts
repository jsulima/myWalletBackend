import { afterEach, describe, expect, it, vi } from 'vitest';

function fakeReq(ip: string) {
  return { ip, method: 'POST', headers: {}, app: { get: () => false } };
}

function fakeRes() {
  return {
    statusCode: 200,
    body: undefined as unknown,
    setHeader() { return this; },
    getHeader() { return undefined; },
    status(code: number) { this.statusCode = code; return this; },
    json(body: unknown) { this.body = body; return this; },
    send(body: unknown) { this.body = body; return this; },
  };
}

async function hit(limiter: any, ip: string) {
  const res = fakeRes();
  const next = vi.fn();
  await limiter(fakeReq(ip), res, next);
  return { res, next };
}

async function exhaust(limiter: any, limit: number, ip: string) {
  for (let i = 0; i < limit; i += 1) {
    const { res, next } = await hit(limiter, ip);
    expect(res.statusCode).toBe(200);
    expect(next).toHaveBeenCalledTimes(1);
  }
  return hit(limiter, ip);
}

const originalEnv = { ...process.env };

afterEach(() => {
  process.env = { ...originalEnv };
  vi.resetModules();
});

describe('rate limiters', () => {
  it('allows 10 auth requests per IP per 15 minutes, then returns 429', async () => {
    const { authLimiter } = await import('../src/utils/rateLimit');
    const blocked = await exhaust(authLimiter, 10, '10.10.0.1');

    expect(blocked.res.statusCode).toBe(429);
    expect(blocked.res.body).toEqual({ error: 'Too many requests, please try again later.' });
    expect(blocked.next).not.toHaveBeenCalled();
  });

  it('keeps separate counters for different IPs', async () => {
    const { authLimiter } = await import('../src/utils/rateLimit');
    await exhaust(authLimiter, 10, '10.10.0.2');
    const other = await hit(authLimiter, '10.10.0.3');

    expect(other.res.statusCode).toBe(200);
    expect(other.next).toHaveBeenCalledTimes(1);
  });

  it('limits currency refresh and payment endpoints', async () => {
    const { refreshLimiter, paymentsLimiter } = await import('../src/utils/rateLimit');

    expect((await exhaust(refreshLimiter, 30, '10.10.0.4')).res.statusCode).toBe(429);
    expect((await exhaust(paymentsLimiter, 60, '10.10.0.5')).res.statusCode).toBe(429);
  });

  it('honours env overrides', async () => {
    vi.resetModules();
    process.env.RATE_LIMIT_AUTH = '2';
    const { authLimiter } = await import('../src/utils/rateLimit');

    expect((await exhaust(authLimiter, 2, '10.10.0.6')).res.statusCode).toBe(429);
  });
});
