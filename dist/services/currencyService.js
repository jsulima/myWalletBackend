"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.refreshCurrencyRates = refreshCurrencyRates;
exports.getRateSnapshot = getRateSnapshot;
exports.fetchCurrencyRates = fetchCurrencyRates;
exports.getUSDRatesMap = getUSDRatesMap;
exports.convertAmount = convertAmount;
const axios_1 = __importDefault(require("axios"));
const db_1 = require("../utils/db");
const decimal_1 = require("../utils/decimal");
const CACHE_TTL = 1000 * 60 * 60 * 4; // 4 hours
const MAX_STALE = 1000 * 60 * 60 * 24; // trust persisted rates for up to a day
const FAILURE_COOLDOWN = 1000 * 60 * 5; // do not hammer the provider after a failure
const HTTP_TIMEOUT = 5000;
const CURRENCY_CODES = {
    840: 'USD',
    980: 'UAH',
    978: 'EUR',
};
const FALLBACK_RATES = [
    { from: 'USD', to: 'UAH', rate: 40 },
    { from: 'UAH', to: 'USD', rate: 1 / 40 },
    { from: 'EUR', to: 'UAH', rate: 43 },
    { from: 'UAH', to: 'EUR', rate: 1 / 43 },
];
let cache = null;
let refreshInFlight = null;
let lastFailureAt = 0;
function makeSnapshot(rates, source, fetchedAt = new Date()) {
    return { rates, fetchedAt, source };
}
async function fetchFromMonobank() {
    const response = await axios_1.default.get('https://api.monobank.ua/bank/currency', {
        timeout: HTTP_TIMEOUT,
    });
    const rates = [];
    response.data.forEach((item) => {
        const from = CURRENCY_CODES[item.currencyCodeA];
        const to = CURRENCY_CODES[item.currencyCodeB];
        if (!from || !to)
            return;
        // Prefer the mid-market of buy/sell, fall back to the cross rate.
        const rate = item.rateSell
            ? (item.rateSell + (item.rateBuy || item.rateSell)) / 2
            : item.rateCross;
        if (rate && rate > 0) {
            rates.push({ from, to, rate });
            rates.push({ from: to, to: from, rate: 1 / rate });
        }
    });
    if (rates.length === 0) {
        throw new Error('No supported currency pairs returned by Monobank');
    }
    return makeSnapshot(rates, 'monobank');
}
async function loadPersistedRates() {
    try {
        const rows = await db_1.prisma.currencyRate.findMany();
        if (rows.length === 0)
            return null;
        const fetchedAt = rows.reduce((latest, row) => (row.fetchedAt > latest ? row.fetchedAt : latest), new Date(0));
        return {
            rates: rows.map(({ from, to, rate }) => ({ from, to, rate: (0, decimal_1.toNumber)(rate) })),
            fetchedAt,
            source: 'monobank',
        };
    }
    catch (error) {
        // The table may not exist yet on deployments that have not run migrations.
        console.error('Failed to load persisted currency rates:', error);
        return null;
    }
}
async function persistRates(rates, fetchedAt) {
    try {
        await db_1.prisma.$transaction(rates.map(({ from, to, rate }) => db_1.prisma.currencyRate.upsert({
            where: { from_to: { from, to } },
            create: { from, to, rate, source: 'monobank', fetchedAt },
            update: { rate, source: 'monobank', fetchedAt },
        })));
    }
    catch (error) {
        // Rates are a cache: persistence failure must not break the API.
        console.error('Failed to persist currency rates:', error);
    }
}
/** Force a provider refresh. Concurrent callers share a single HTTP request. */
async function refreshCurrencyRates() {
    if (refreshInFlight)
        return refreshInFlight;
    refreshInFlight = (async () => {
        const fresh = await fetchFromMonobank();
        await persistRates(fresh.rates, fresh.fetchedAt);
        cache = fresh;
        lastFailureAt = 0;
        return fresh;
    })();
    try {
        return await refreshInFlight;
    }
    finally {
        refreshInFlight = null;
    }
}
/** Returns cached -> persisted -> freshly fetched -> stale persisted -> hardcoded rates. */
async function getRateSnapshot() {
    const now = Date.now();
    if (cache && now - cache.fetchedAt.getTime() < CACHE_TTL)
        return cache;
    const persisted = await loadPersistedRates();
    if (persisted) {
        cache = persisted;
        if (now - persisted.fetchedAt.getTime() < MAX_STALE)
            return persisted;
    }
    if (now - lastFailureAt < FAILURE_COOLDOWN) {
        return persisted ?? makeSnapshot(FALLBACK_RATES, 'fallback', new Date(lastFailureAt));
    }
    try {
        return await refreshCurrencyRates();
    }
    catch (error) {
        lastFailureAt = now;
        console.error('Failed to refresh currency rates:', error);
        return persisted ?? makeSnapshot(FALLBACK_RATES, 'fallback', new Date(now));
    }
}
async function fetchCurrencyRates() {
    return (await getRateSnapshot()).rates;
}
/** Rates to USD for every supported currency, used by analytics. */
async function getUSDRatesMap() {
    const rates = await fetchCurrencyRates();
    const map = { USD: 1 };
    rates.forEach((r) => {
        if (r.to === 'USD' && map[r.from] === undefined)
            map[r.from] = r.rate;
    });
    rates.forEach((r) => {
        if (r.from === 'USD' && map[r.to] === undefined)
            map[r.to] = 1 / r.rate;
    });
    // Derive indirect pairs (e.g. EUR -> USD via UAH) so analytics never
    // silently treat an unsupported currency as 1 USD.
    for (const r of rates) {
        const toUSD = map[r.to];
        if (r.rate > 0 && toUSD !== undefined && map[r.from] === undefined) {
            map[r.from] = r.rate * toUSD;
        }
    }
    for (const r of rates) {
        const fromUSD = map[r.from];
        if (r.rate > 0 && fromUSD !== undefined && map[r.to] === undefined) {
            map[r.to] = fromUSD / r.rate;
        }
    }
    return map;
}
/** Pure conversion; call it BEFORE opening a business transaction. */
async function convertAmount(amount, from, to) {
    if (from === to)
        return { convertedAmount: amount, rate: 1 };
    const rates = await fetchCurrencyRates();
    const direct = rates.find((r) => r.from === from && r.to === to);
    if (direct) {
        return { convertedAmount: amount * direct.rate, rate: direct.rate };
    }
    // Cross rate through a common pivot (UAH or USD).
    for (const pivot of ['UAH', 'USD']) {
        const fromToPivot = rates.find((r) => r.from === from && r.to === pivot);
        const toToPivot = rates.find((r) => r.from === to && r.to === pivot);
        if (fromToPivot && toToPivot && toToPivot.rate > 0) {
            const rate = fromToPivot.rate / toToPivot.rate;
            return { convertedAmount: amount * rate, rate };
        }
    }
    throw new Error(`Exchange rate not found for ${from} to ${to}`);
}
