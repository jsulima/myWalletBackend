# myWallet Backend API

Node.js / Express REST API for the myWallet personal finance application. TypeScript + Prisma over MySQL 8.

> [!NOTE]
> Історія бази даних (перехід PostgreSQL → MySQL, особливість із `0_baseline`, деплой через Jenkins) і робочі практики — в [docs/ENGINEERING_NOTES.md](docs/ENGINEERING_NOTES.md).

## Features

- 🔐 **JWT Authentication** — register, login, `/auth/me`, profile update and server-side logout; secret is mandatory, no fallback values. Tokens carry `tokenVersion`, which logout increments to invalidate earlier sessions.
- 💼 **Wallets** — CRUD, ordering, USD summary across currencies; `CASH`/`CARD` types and colors.
- 💸 **Transactions** — income/expense CRUD with automatic balance updates and reversal logic.
- 🔁 **Transfers** — create/list transfers between wallets with an explicit exchange rate.
- 📁 **Categories** — per-user categories plus shared system categories (`userId === null`).
- 📊 **Budgets & Periods** — budgets, named periods, cloning, analytics, category analytics.
- 🎯 **Savings goals** and **Credits/loans** — CRUD, payment flow, credit summary.
- 🔄 **Subscriptions** — CRUD, scheduled next payment, manual pay, initial payment on creation.
- 📅 **Planned expenses** — CRUD with frequency/due day.
- 💱 **Currency rates** — cached/persisted rates from Monobank with a built-in fallback; conversion runs outside DB transactions.
- 💎 **Decimal storage** — money as `DECIMAL(18,2)`, rates as `DECIMAL(18,8)`; JSON responses remain numeric.
- 🛡️ **Ownership checks** — foreign `walletId`/`categoryId`/`periodId` are rejected with `403`.

## Tech Stack

- **Node.js 18+**, **TypeScript 5.9**, **tsx** for dev
- **Express 5**, **helmet**, **cors**
- **Prisma 5.22** / **@prisma/client**, **MySQL 8**
- **JWT** (`jsonwebtoken`), **bcrypt**, **Zod 4**
- **axios** for Monobank, **dotenv**

## Getting Started

### Prerequisites

- Node.js 18+
- MySQL 8 instance running (`docker compose up -d` starts `mysql:8.0` on port 3306)
- `npm`

### Installation

1. **Install dependencies**

   ```bash
   cd myWalletBackend
   npm install
   ```

2. **Configure environment** — create `.env` in the backend root:

   ```env
   PORT=4000
   DATABASE_URL="mysql://user:password@localhost:3306/mywallet"
   SHADOW_DATABASE_URL="mysql://user:password@localhost:3306/mywallet_shadow"
   JWT_SECRET="your_secure_secret_here"
   CORS_ORIGIN="https://app.mywallet.pp.ua"
   TRUST_PROXY=1
   RATE_LIMIT_GLOBAL=1000
   RATE_LIMIT_AUTH=10
   RATE_LIMIT_REFRESH=30
   RATE_LIMIT_PAYMENTS=60
   ```

   `JWT_SECRET` is mandatory: the API exits at startup if it is missing. `CORS_ORIGIN` is a comma-separated allowlist; it defaults to `http://localhost:5173` for local development, so production must set it to `https://app.mywallet.pp.ua` (plus any other frontend domains). Rate-limit values are requests per 15 minutes; `TRUST_PROXY=1` is needed behind a reverse proxy so limits use the real client IP. There is no backend `.env.example`; use the block above. Never commit `.env`.

3. **Prepare the database**

   ```bash
   npx prisma generate
   npx prisma migrate deploy
   ```

   For local schema changes use `npx prisma migrate dev --name <change>`. `db push` is a leftover from the PostgreSQL era and is not used for deployment. See [ENGINEERING_NOTES.md](docs/ENGINEERING_NOTES.md).

4. **Run**

   ```bash
   npm run dev     # tsx watch src/index.ts
   # or
   npm run build && npm start   # tsc -> dist/index.js
   ```

   API base: `http://localhost:4000/api`; health check: `http://localhost:4000/health`.

### Scripts

| Command | Description |
|---|---|
| `npm run dev` | Dev server with reload (`tsx watch`) |
| `npm run build` | `tsc` → `dist/` (compiled files are committed to git) |
| `npm start` | Run compiled `dist/index.js` |
| `npm test` | Vitest unit suite (mocked Prisma/HTTP, no real DB) |
| `npm run test:watch` | Vitest in watch mode |

> `dist/` is tracked in git. Always run `npm run build` after changing `src/` so Jenkins serves the compiled code.

## API Endpoints

All `/api/*` endpoints except `POST /auth/register`, `POST /auth/login` and `GET /currency/rates` require `Authorization: Bearer <token>`. Validation errors are returned as `400` with Zod issues; ownership violations are `403`, or `404` where the resource must not be distinguishable from a missing one (e.g. `getCategoryAnalytics`).

### Auth

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/auth/register` | Register and receive a token |
| POST | `/api/auth/login` | Login and receive a token |
| POST | `/api/auth/logout` | Invalidate all existing tokens for the user (increments `tokenVersion`) |
| GET | `/api/auth/me` | Current user |
| PATCH | `/api/auth/profile` | Update profile (e.g. language) |

### Wallets, categories, transactions, transfers

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/wallets` | List wallets |
| GET | `/api/wallets/summary` | Total balance converted to USD |
| POST | `/api/wallets` | Create wallet |
| POST | `/api/wallets/reorder` | Persist wallet order |
| PUT | `/api/wallets/:id` | Update wallet |
| DELETE | `/api/wallets/:id` | Delete wallet |
| GET | `/api/categories` | List personal + system categories |
| POST | `/api/categories` | Create category |
| PUT | `/api/categories/:id` | Update category |
| DELETE | `/api/categories/:id` | Delete category |
| GET | `/api/transactions` | List transactions (`?walletId`, `?creditId`, `?subscriptionId`) |
| POST | `/api/transactions` | Create transaction (updates balance) |
| PUT | `/api/transactions/:id` | Update transaction (reverts/reapplies balance) |
| DELETE | `/api/transactions/:id` | Delete transaction (reverts balance) |
| GET | `/api/transfers` | List transfers |
| POST | `/api/transfers` | Create transfer between wallets |

### Budgets, savings, credits

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/budgets` | List budgets |
| POST | `/api/budgets` | Create budget (validates category and period ownership) |
| PUT | `/api/budgets/:id` | Update budget (validates `periodId`) |
| DELETE | `/api/budgets/:id` | Delete budget |
| GET | `/api/budgets/analytics/:categoryId` | Category analytics |
| GET | `/api/budget-periods` | List periods |
| POST | `/api/budget-periods` | Create period |
| PATCH | `/api/budget-periods/:id` | Update period (syncs related budgets) |
| DELETE | `/api/budget-periods/:id` | Delete period |
| GET | `/api/budget-periods/:id/analytics` | Period analytics |
| POST | `/api/budget-periods/:id/clone` | Clone a period |
| GET | `/api/savings` | List savings goals |
| POST | `/api/savings` | Create savings goal |
| PUT | `/api/savings/:id` | Update savings goal |
| DELETE | `/api/savings/:id` | Delete savings goal |
| GET | `/api/credits` | List credits |
| GET | `/api/credits/summary` | Debt/monthly summary by currency |
| POST | `/api/credits` | Create credit |
| PUT | `/api/credits/:id` | Update credit |
| DELETE | `/api/credits/:id` | Delete credit |
| POST | `/api/credits/:id/pay` | Pay credit (creates a transaction) |

### Subscriptions, planned expenses, currency

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/subscriptions` | List subscriptions |
| POST | `/api/subscriptions` | Create subscription (optional initial payment) |
| PUT | `/api/subscriptions/:id` | Update subscription |
| POST | `/api/subscriptions/:id/pay` | Pay subscription |
| DELETE | `/api/subscriptions/:id` | Delete subscription |
| GET | `/api/planned-expenses` | List planned expenses |
| POST | `/api/planned-expenses` | Create planned expense |
| PUT | `/api/planned-expenses/:id` | Update planned expense |
| DELETE | `/api/planned-expenses/:id` | Delete planned expense |
| GET | `/api/currency/rates` | Cached/persisted rates (no provider call) |
| POST | `/api/currency/refresh` | Force refresh and persist rates (auth required) |

## Database

Prisma models: `User`, `Wallet`, `Category`, `Transaction`, `Transfer`, `Budget`, `BudgetPeriod`, `SavingGoal`, `Credit`, `Subscription`, `PlannedExpense`, `CurrencyRate`. `User.tokenVersion` starts at `0` and is incremented on logout. Monetary columns use `DECIMAL(18,2)`, rates `DECIMAL(18,8)`, interest rate `DECIMAL(5,2)`; `Prisma.Decimal` values are converted back to JSON numbers by a response middleware, so clients see plain numbers. Source of truth: [prisma/schema.prisma](prisma/schema.prisma); history: [prisma/migrations/](prisma/migrations/).

Deployment is via **Jenkins** using `prisma migrate deploy`; commits are made manually. `0_baseline` is intentionally gitignored — do not assume a fresh database during deployment. Before committing a schema change: `npx prisma validate`, `npx prisma migrate status`, `npx prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --script`, then `npm run build`. Details in [ENGINEERING_NOTES.md](docs/ENGINEERING_NOTES.md).

## Project Structure

```
myWalletBackend/
├── src/
│   ├── controllers/     # request handlers and business logic
│   ├── middlewares/     # JWT auth (authenticate)
│   ├── routes/          # Express routers (one per domain)
│   ├── services/        # currencyService (rates, cache, conversion)
│   ├── utils/           # db.ts, jwt.ts
│   └── index.ts         # app setup, fail-fast JWT check, listen
├── prisma/
│   ├── schema.prisma
│   └── migrations/      # applied in order by migrate deploy
├── dist/                # compiled TypeScript (tracked in git)
├── docs/ENGINEERING_NOTES.md
└── .env                 # local configuration, not committed
```

## Known Limitations

- Decimal precision is enforced in the database; arithmetic in analytics/API responses still goes through JS numbers (`src/utils/decimal.ts`).
- Rate-limit counters are in memory per process; with multiple backend replicas they need a shared store (e.g. Redis).
- Backend tests are unit-level with mocked Prisma/HTTP (`tests/`); there is no integration suite against a real database yet.
- Logout increments `tokenVersion`, so it invalidates every session of that user; there is no per-device/per-token revocation yet. The middleware performs a user lookup on every authenticated request to check the version.

## License

Private / Proprietary.
