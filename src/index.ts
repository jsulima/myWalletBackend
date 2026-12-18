import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import dotenv from 'dotenv';

dotenv.config();

const app = express();
const port = process.env.PORT || 4000;

import authRoutes from './routes/authRoutes';
import walletRoutes from './routes/walletRoutes';
import categoryRoutes from './routes/categoryRoutes';
import transactionRoutes from './routes/transactionRoutes';
import budgetRoutes from './routes/budgetRoutes';
import savingRoutes from './routes/savingRoutes';
import creditRoutes from './routes/creditRoutes';
import transferRoutes from './routes/transferRoutes';
import currencyRoutes from './routes/currencyRoutes';
import budgetPeriodRoutes from './routes/budgetPeriodRoutes';
import subscriptionRoutes from './routes/subscriptionRoutes';
import plannedExpenseRoutes from './routes/plannedExpenseRoutes';
import { getJwtSecret } from './utils/jwt';
import { decimalsToNumbers } from './utils/decimal';
import { getCorsOptions } from './utils/cors';
import { globalLimiter } from './utils/rateLimit';

// Middlewares
// Behind a reverse proxy the client IP comes from X-Forwarded-For; enable only
// when the proxy is trusted, otherwise the limit can be bypassed by spoofing it.
if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);

app.use(helmet());
app.use(cors(getCorsOptions()));
app.use(globalLimiter);
app.use(express.json());

// Prisma Decimals serialize to strings by default; keep the API contract numeric.
app.use((req, res, next) => {
  const originalJson = res.json.bind(res);
  res.json = ((body: unknown) => originalJson(decimalsToNumbers(body))) as typeof res.json;
  next();
});

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/wallets', walletRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/transactions', transactionRoutes);
app.use('/api/budgets', budgetRoutes);
app.use('/api/savings', savingRoutes);
app.use('/api/credits', creditRoutes);
app.use('/api/transfers', transferRoutes);
app.use('/api/currency', currencyRoutes);
app.use('/api/budget-periods', budgetPeriodRoutes);
app.use('/api/subscriptions', subscriptionRoutes);
app.use('/api/planned-expenses', plannedExpenseRoutes);

// Basic route
app.get('/health', (req, res) => {
  res.json({ status: 'ok', message: 'myWallet API is running!' });
});

// Fail fast on misconfiguration instead of issuing tokens that cannot be verified.
try {
  getJwtSecret();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}

app.listen(port, () => {
  console.log(`Server is running on http://localhost:${port}`);
});
