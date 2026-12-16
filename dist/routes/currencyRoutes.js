"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const currencyController_1 = require("../controllers/currencyController");
const authMiddleware_1 = require("../middlewares/authMiddleware");
const router = (0, express_1.Router)();
router.get('/rates', currencyController_1.getCurrencyRates);
router.post('/refresh', authMiddleware_1.authenticate, currencyController_1.refreshRates);
exports.default = router;
