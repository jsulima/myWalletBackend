"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.toNumber = toNumber;
exports.toDecimal = toDecimal;
exports.decimalsToNumbers = decimalsToNumbers;
const client_1 = require("@prisma/client");
/** Read a Prisma Decimal (or plain value) as a JS number for arithmetic/analytics. */
function toNumber(value) {
    if (value === null || value === undefined)
        return 0;
    if (typeof value === 'number')
        return value;
    if (value instanceof client_1.Prisma.Decimal)
        return value.toNumber();
    return Number(value);
}
/** Pass a value to Prisma as an exact Decimal (Decimal inputs are kept as-is). */
function toDecimal(value) {
    return value instanceof client_1.Prisma.Decimal ? value : new client_1.Prisma.Decimal(value);
}
/** Deep-convert Prisma Decimals to numbers so the JSON API contract stays unchanged. */
function decimalsToNumbers(value) {
    if (value instanceof client_1.Prisma.Decimal)
        return value.toNumber();
    if (Array.isArray(value))
        return value.map(decimalsToNumbers);
    if (value && typeof value === 'object' && !(value instanceof Date)) {
        const result = {};
        for (const [key, item] of Object.entries(value)) {
            result[key] = decimalsToNumbers(item);
        }
        return result;
    }
    return value;
}
