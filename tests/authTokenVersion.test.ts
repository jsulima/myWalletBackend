import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';

const USER = '11111111-1111-4111-8111-111111111111';
const SECRET = 'test-secret';
const originalEnv = { ...process.env };

function mockRes() {
  return {
    statusCode: 200,
    body: undefined as unknown,
    status(code: number) { this.statusCode = code; return this; },
    json(body: unknown) { this.body = body; return this; },
  };
}

function mockUserDb(user: unknown) {
  const findUnique = vi.fn().mockResolvedValue(user);
  const update = vi.fn().mockResolvedValue({ tokenVersion: 1 });
  vi.doMock('../src/utils/db', () => ({
    prisma: { user: { findUnique, update } },
  }));
  return { findUnique, update };
}

beforeEach(() => {
  vi.resetModules();
  process.env.JWT_SECRET = SECRET;
});

afterEach(() => {
  process.env = { ...originalEnv };
});

describe('authenticate with tokenVersion', () => {
  it('accepts a token whose version matches the user', async () => {
    mockUserDb({ tokenVersion: 2 });
    const { authenticate } = await import('../src/middlewares/authMiddleware');
    const req = { headers: { authorization: `Bearer ${jwt.sign({ userId: USER, tokenVersion: 2 }, SECRET)}` } } as never;
    const res = mockRes();
    const next = vi.fn();

    await authenticate(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect((req as { userId?: string }).userId).toBe(USER);
    expect(res.statusCode).toBe(200);
  });

  it('rejects a token invalidated by logout', async () => {
    mockUserDb({ tokenVersion: 3 });
    const { authenticate } = await import('../src/middlewares/authMiddleware');
    const req = { headers: { authorization: `Bearer ${jwt.sign({ userId: USER, tokenVersion: 2 }, SECRET)}` } } as never;
    const res = mockRes();
    const next = vi.fn();

    await authenticate(req, res, next);

    expect(res.statusCode).toBe(401);
    expect(res.body).toEqual({ error: 'Unauthorized: Invalid token' });
    expect(next).not.toHaveBeenCalled();
  });

  it('accepts legacy tokens without tokenVersion while the user is at version 0', async () => {
    mockUserDb({ tokenVersion: 0 });
    const { authenticate } = await import('../src/middlewares/authMiddleware');
    const req = { headers: { authorization: `Bearer ${jwt.sign({ userId: USER }, SECRET)}` } } as never;
    const res = mockRes();
    const next = vi.fn();

    await authenticate(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
  });

  it('rejects a token for a user that no longer exists', async () => {
    mockUserDb(null);
    const { authenticate } = await import('../src/middlewares/authMiddleware');
    const req = { headers: { authorization: `Bearer ${jwt.sign({ userId: USER, tokenVersion: 0 }, SECRET)}` } } as never;
    const res = mockRes();
    const next = vi.fn();

    await authenticate(req, res, next);

    expect(res.statusCode).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });
});

describe('auth controller tokenVersion', () => {
  it('includes tokenVersion in a freshly issued login token', async () => {
    vi.doMock('bcrypt', () => ({
      default: { compare: vi.fn().mockResolvedValue(true), hash: vi.fn() },
    }));
    mockUserDb({
      id: USER, email: 'user@example.com', name: 'User', language: 'en',
      passwordHash: 'hash', tokenVersion: 4,
    });
    const { login } = await import('../src/controllers/authController');
    const res = mockRes();

    await login({ body: { email: 'user@example.com', password: 'secret' } } as never, res as never);

    expect(res.statusCode).toBe(200);
    const token = (res.body as { token: string }).token;
    expect(jwt.verify(token, SECRET)).toMatchObject({ userId: USER, tokenVersion: 4 });
  });

  it('increment tokenVersion on logout', async () => {
    const { update } = mockUserDb(null);
    const { logout } = await import('../src/controllers/authController');
    const res = mockRes();

    await logout({ userId: USER } as never, res as never);

    expect(update).toHaveBeenCalledWith({
      where: { id: USER },
      data: { tokenVersion: { increment: 1 } },
      select: { tokenVersion: true },
    });
    expect(res.statusCode).toBe(200);
  });

  it('rejects logout without an authenticated user', async () => {
    mockUserDb(null);
    const { logout } = await import('../src/controllers/authController');
    const res = mockRes();

    await logout({} as never, res as never);

    expect(res.statusCode).toBe(401);
  });
});
