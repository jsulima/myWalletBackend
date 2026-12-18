import type { CorsOptions } from 'cors';

const DEFAULT_ORIGINS = ['http://localhost:5173'];

/** Comma-separated `CORS_ORIGIN`; defaults to the local Vite dev server. */
export function getAllowedOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  const configured = env.CORS_ORIGIN
    ?.split(',')
    .map((origin) => origin.trim().replace(/\/$/, ''))
    .filter(Boolean);

  return configured && configured.length > 0 ? configured : [...DEFAULT_ORIGINS];
}

export function getCorsOptions(env: NodeJS.ProcessEnv = process.env): CorsOptions {
  return {
    origin: getAllowedOrigins(env),
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  };
}
