import { describe, expect, it, vi } from 'vitest';
import cors from 'cors';
import { getAllowedOrigins, getCorsOptions } from '../src/utils/cors';

describe('CORS configuration', () => {
  it('defaults to the local Vite origin when CORS_ORIGIN is not set', () => {
    expect(getAllowedOrigins({})).toEqual(['http://localhost:5173']);
  });

  it('parses a comma-separated allowlist and strips trailing slashes', () => {
    expect(getAllowedOrigins({ CORS_ORIGIN: 'https://app.mywallet.pp.ua/, http://localhost:5173' })).toEqual([
      'https://app.mywallet.pp.ua',
      'http://localhost:5173',
    ]);
  });

  it('builds cors options with the expected methods and headers', () => {
    expect(getCorsOptions({ CORS_ORIGIN: 'https://app.mywallet.pp.ua' })).toEqual({
      origin: ['https://app.mywallet.pp.ua'],
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
    });
  });

  it('sets Access-Control-Allow-Origin only for allowed origins', () => {
    const options = getCorsOptions({ CORS_ORIGIN: 'https://app.mywallet.pp.ua' });

    const run = (origin: string) => {
      const setHeader = vi.fn();
      const req = { method: 'GET', headers: { origin } };
      const res = { setHeader, getHeader: vi.fn(), end: vi.fn() };
      const next = vi.fn();
      cors(options)(req as never, res as never, next);
      return { setHeader, next };
    };

    const allowed = run('https://app.mywallet.pp.ua');
    expect(allowed.setHeader).toHaveBeenCalledWith('Access-Control-Allow-Origin', 'https://app.mywallet.pp.ua');
    expect(allowed.next).toHaveBeenCalledTimes(1);

    const denied = run('https://evil.example');
    expect(denied.setHeader).not.toHaveBeenCalledWith('Access-Control-Allow-Origin', expect.anything());
    expect(denied.next).toHaveBeenCalledTimes(1);
  });
});
