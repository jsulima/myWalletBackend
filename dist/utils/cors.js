"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getAllowedOrigins = getAllowedOrigins;
exports.getCorsOptions = getCorsOptions;
const DEFAULT_ORIGINS = ['http://localhost:5173'];
/** Comma-separated `CORS_ORIGIN`; defaults to the local Vite dev server. */
function getAllowedOrigins(env = process.env) {
    const configured = env.CORS_ORIGIN
        ?.split(',')
        .map((origin) => origin.trim().replace(/\/$/, ''))
        .filter(Boolean);
    return configured && configured.length > 0 ? configured : [...DEFAULT_ORIGINS];
}
function getCorsOptions(env = process.env) {
    return {
        origin: getAllowedOrigins(env),
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization'],
    };
}
