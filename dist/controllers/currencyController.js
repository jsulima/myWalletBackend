"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.refreshRates = exports.getCurrencyRates = void 0;
const currencyService_1 = require("../services/currencyService");
const getCurrencyRates = async (req, res) => {
    try {
        const rates = await (0, currencyService_1.fetchCurrencyRates)();
        res.json(rates);
    }
    catch (error) {
        res.status(500).json({ error: 'Failed to fetch currency rates' });
    }
};
exports.getCurrencyRates = getCurrencyRates;
const refreshRates = async (req, res) => {
    try {
        const snapshot = await (0, currencyService_1.refreshCurrencyRates)();
        res.json(snapshot);
    }
    catch (error) {
        console.error('Manual currency rate refresh failed:', error);
        res.status(500).json({ error: 'Failed to refresh currency rates' });
    }
};
exports.refreshRates = refreshRates;
