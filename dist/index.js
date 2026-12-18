"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = __importDefault(require("express"));
const cors_1 = __importDefault(require("cors"));
const helmet_1 = __importDefault(require("helmet"));
const dotenv_1 = __importDefault(require("dotenv"));
dotenv_1.default.config();
const app = (0, express_1.default)();
const port = process.env.PORT || 4000;
const authRoutes_1 = __importDefault(require("./routes/authRoutes"));
const walletRoutes_1 = __importDefault(require("./routes/walletRoutes"));
const categoryRoutes_1 = __importDefault(require("./routes/categoryRoutes"));
const transactionRoutes_1 = __importDefault(require("./routes/transactionRoutes"));
const budgetRoutes_1 = __importDefault(require("./routes/budgetRoutes"));
const savingRoutes_1 = __importDefault(require("./routes/savingRoutes"));
const creditRoutes_1 = __importDefault(require("./routes/creditRoutes"));
const transferRoutes_1 = __importDefault(require("./routes/transferRoutes"));
const currencyRoutes_1 = __importDefault(require("./routes/currencyRoutes"));
const budgetPeriodRoutes_1 = __importDefault(require("./routes/budgetPeriodRoutes"));
const subscriptionRoutes_1 = __importDefault(require("./routes/subscriptionRoutes"));
const plannedExpenseRoutes_1 = __importDefault(require("./routes/plannedExpenseRoutes"));
const jwt_1 = require("./utils/jwt");
const decimal_1 = require("./utils/decimal");
const cors_2 = require("./utils/cors");
const rateLimit_1 = require("./utils/rateLimit");
// Middlewares
// Behind a reverse proxy the client IP comes from X-Forwarded-For; enable only
// when the proxy is trusted, otherwise the limit can be bypassed by spoofing it.
if (process.env.TRUST_PROXY === '1')
    app.set('trust proxy', 1);
app.use((0, helmet_1.default)());
app.use((0, cors_1.default)((0, cors_2.getCorsOptions)()));
app.use(rateLimit_1.globalLimiter);
app.use(express_1.default.json());
// Prisma Decimals serialize to strings by default; keep the API contract numeric.
app.use((req, res, next) => {
    const originalJson = res.json.bind(res);
    res.json = ((body) => originalJson((0, decimal_1.decimalsToNumbers)(body)));
    next();
});
// Routes
app.use('/api/auth', authRoutes_1.default);
app.use('/api/wallets', walletRoutes_1.default);
app.use('/api/categories', categoryRoutes_1.default);
app.use('/api/transactions', transactionRoutes_1.default);
app.use('/api/budgets', budgetRoutes_1.default);
app.use('/api/savings', savingRoutes_1.default);
app.use('/api/credits', creditRoutes_1.default);
app.use('/api/transfers', transferRoutes_1.default);
app.use('/api/currency', currencyRoutes_1.default);
app.use('/api/budget-periods', budgetPeriodRoutes_1.default);
app.use('/api/subscriptions', subscriptionRoutes_1.default);
app.use('/api/planned-expenses', plannedExpenseRoutes_1.default);
// Basic route
app.get('/health', (req, res) => {
    res.json({ status: 'ok', message: 'myWallet API is running!' });
});
// Fail fast on misconfiguration instead of issuing tokens that cannot be verified.
try {
    (0, jwt_1.getJwtSecret)();
}
catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
}
app.listen(port, () => {
    console.log(`Server is running on http://localhost:${port}`);
});
