"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.paymentsLimiter = exports.refreshLimiter = exports.authLimiter = exports.globalLimiter = void 0;
const express_rate_limit_1 = __importDefault(require("express-rate-limit"));
const WINDOW_MS = 15 * 60 * 1000;
function envLimit(name, fallback) {
    const parsed = Number(process.env[name]);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}
const message = { error: 'Too many requests, please try again later.' };
const baseOptions = {
    windowMs: WINDOW_MS,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message,
};
exports.globalLimiter = (0, express_rate_limit_1.default)({
    ...baseOptions,
    limit: envLimit('RATE_LIMIT_GLOBAL', 1000),
});
exports.authLimiter = (0, express_rate_limit_1.default)({
    ...baseOptions,
    limit: envLimit('RATE_LIMIT_AUTH', 10),
});
exports.refreshLimiter = (0, express_rate_limit_1.default)({
    ...baseOptions,
    limit: envLimit('RATE_LIMIT_REFRESH', 30),
});
exports.paymentsLimiter = (0, express_rate_limit_1.default)({
    ...baseOptions,
    limit: envLimit('RATE_LIMIT_PAYMENTS', 60),
});
