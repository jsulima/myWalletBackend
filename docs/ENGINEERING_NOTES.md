# myWallet — контекст і практики розробки

Коротка пам'ятка, щоб швидко відновити контекст після перерви. Основна частина стосується БД: у проєкті була зміна двигуна, і частина документації досі описує старий стан.

## 1. Історія бази даних

| Етап | Стан | Слід у репозиторії |
|---|---|---|
| Початок | PostgreSQL, `provider = "postgresql"`, схема синхронізувалась через `npx prisma db push` | Три копії `lxc_setup.md` (корінь, `myWallet/`, `myWalletBackend/`) досі описують встановлення PostgreSQL і `postgresql://...` — це **історичні** файли |
| Перехід на MySQL | `provider = "mysql"` у `prisma/schema.prisma`, `docker-compose.yml` піднімає `mysql:8.0`, `DATABASE_URL` має вигляд `mysql://...` | Поточний стан усього backend-репо |
| Міграції | З'явились окремі `migration.sql` у `prisma/migrations/<timestamp>_<name>/` | Див. перелік нижче |
| Baseline | `prisma/migrations/0_baseline/migration.sql` існує **локально**, але виключений через `.gitignore` (`Do not push baseline migration to production`) | У git/backend-репо його немає навмисно: база вже існувала після зміни двигуна, з нуля її не відтворюють |
| Деплой | Деплой здійснюється через **Jenkins**; коміти робить автор вручну | Конфігурація Jenkins-пайплайну не лежить у цьому репо — не припускай, що на проді можна `migrate reset`/`db push --force-reset` |

Міграції, що є в git (хронологічно):

- `20260411100000_add_subscription_id` — зв'язок транзакції з підпискою;
- `20260418075300_add_credit_status_and_commission` — статус і комісія кредиту;
- `20260418165600_add_wallet_type` — `CASH`/`CARD`;
- `20260418171600_add_wallet_color` — колір гаманця;
- `20260723120000_init_planned_expenses` — планові витрати;
- `20261216120000_add_currency_rates` — таблиця `CurrencyRate` (курси валют);
- `20261216150000_convert_money_to_decimal` — конвертація `DOUBLE` → `DECIMAL` (гроші/курси/відсоток);
- `20261217100000_add_user_token_version` — `User.tokenVersion` для серверного logout.

Станом на 17.12.2026 три останні міграції ще **не застосовані локально** (`migrate status` показує pending) і не додані в git — коміт і деплой робить автор вручну. Черговість важлива: `add_currency_rates` → `convert_money_to_decimal` (друга конвертує щойно створену колонку) → `add_user_token_version`. Після деплою попередніх двох треба застосувати й цю, бо middleware звіряє версію з колонкою.

**Відомий локальний drift:** у локальній БД у `_prisma_migrations` є запис `20260411000000_add_credit_history_fields`, якого немає серед файлів репо. Структура при цьому збігається зі схемою (`prisma migrate diff` показував лише відсутню на той момент таблицю `CurrencyRate`). Не видаляй цей запис без потреби й не намагайся «виправити» історію міграцій на проді.

## 2. Правила роботи зі схемою та міграціями

1. **Не пиши SQL від руки.** Генеруй його Prisma: `npx prisma migrate dev --name <change>` або для окремої моделі `npx prisma migrate diff --from-empty --to-schema-datamodel <schema> --script`. Міграція, згенерована Prisma 5.22, байт-у-байт збігається з її виводом (порядок індексів, відступи, charset).
2. **Імена папок** — `<yyyyMMddHHmmss>_<snake_case>`, усередині тільки `migration.sql` (як у всіх попередніх). `migration_lock.toml` у репо немає — це не помилка, так історично склалося.
3. **Зміни мають бути сумісні з існуючою БД.** Оскільки baseline не деплоїться, покладатися на «свіжу базу з нуля» не можна: нові колонки — з дефолтом або nullable, нові таблиці створюй звичайним `CREATE TABLE` (Prisma сам генерує його зі схеми), руйнівні зміни роби за схемою expand → backfill → contract.
4. **Перевірка перед комітом:**

   ```bash
   npx prisma validate
   npx prisma migrate status
   npx prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --script
   npm run build          # tsc; оновлює закомічені dist/*.js
   ```

   Останній diff має показувати **лише** твою нову зміну. Якщо показує більше — зупинись і розберись, доки не пізно.
5. **Після змін у `src/` завжди запускай `npm run build`:** у цьому репо `dist/` закомічений, і Jenkins бере саме його.
6. `.env` у git не потрапляє. Обов'язкові ключі: `PORT`, `DATABASE_URL`, `SHADOW_DATABASE_URL`, `JWT_SECRET`.

## 3. Архітектурні рішення, які легко забути

### Валюти й конвертація

- Єдине джерело курсів — `src/services/currencyService.ts`: **пам'ять (4 год) → таблиця `CurrencyRate` → Monobank → застаріла БД (до 24 год) → вбудований fallback**. Одночасні оновлення ділять один HTTP-запит; помилка провайдера має cooldown 5 хв.
- `POST /api/currency/refresh` (під `authenticate`) примусово оновлює й зберігає курси; `GET /api/currency/rates` віддає кешовані курси.
- **Ніколи не викликай `fetchCurrencyRates()` / `convertAmount()` усередині `prisma.$transaction`.** Конвертацію та інші зовнішні/додаткові запити роби до відкриття транзакції, усередину передавай готові числа. Зараз так зроблено в `createSubscription`, `paySubscription`, `payCredit`.
- `getUSDRatesMap()` виводить непрямі пари через UAH — без цього EUR рахувався як 1 USD в аналітиці.
- Гроші зберігаються як `Decimal`: суми/баланси/ліміти — `DECIMAL(18,2)`, курси — `DECIMAL(18,8)`, `Credit.interestRate` — `DECIMAL(5,2)`. `Float` у схемі більше немає.
- Prisma повертає `Prisma.Decimal`, який у JSON за замовчуванням стає **рядком**. Щоб не ламати контракт із фронтендом, у `index.ts` є middleware з `decimalsToNumbers()` (`src/utils/decimal.ts`): API й надалі віддає `number`. У контролерах арифметику з отриманими з БД значеннями роби через `toNumber()`; для точного знаку мінус у платіжних записах — `toDecimal(...).negated()`.

### Безпека та власність

- `JWT_SECRET` обов'язковий у всіх середовищах: `src/utils/jwt.ts:getJwtSecret()`, fail-fast при старті в `index.ts`. Жодних fallback-секретів більше не додавай — раніше різні значення в контролері й middleware робили всі токени невалідними.
- Кожен чужий ідентифікатор у запиті (`walletId`, `categoryId`, `periodId`, `creditId`, `subscriptionId`) має перевірятися на `userId` **до** будь-якої зміни даних. Системні категорії з `userId === null` дозволені.
- Кожен `catch` має віддати відповідь (порожній `else` у `payCredit` раніше «вішав» запит).
- Токен лежить у `localStorage` (`mywallet_token`), але logout тепер серверний: `POST /auth/logout` інкрементує `User.tokenVersion`, middleware звіряє версію з БД на кожен запит. Токени без `tokenVersion` (видані до міграції) вважаються версією `0` і лишаються валідними до logout.
- CORS обмежено через `CORS_ORIGIN`, rate limiting додано 17.12 (див. context-лог); лишився in-memory характер лічильників.

### Фронтенд

- API-база: `VITE_API_BASE` або `http://localhost:4000/api`; контракт — `myWallet/src/app/services/api.ts`.
- Глобальний стан розділений на доменні контексти в `AppContext.tsx`; логін робить 12 паралельних запитів, кожна мутація підтягує 3–5 ендпоінтів. Не додавай новий стан у моноліт без потреби.
- Тести: frontend `npx vitest run` (3 файли / 16 тестів); backend `npm test` (7 файлів / 42 тести, Prisma/HTTP мокуються, реальна БД не потрібна). `npm run test:watch` — watch-режим.

## 4. Практичний чек-лист перед здачею

- [ ] Схема валідна, міграція згенерована Prisma, а не написана вручну.
- [ ] `migrate diff` між БД і схемою показує тільки нову зміну.
- [ ] Нові/змінені ID перевірені на власника; жодного HTTP/БД-запиту всередині бізнес-транзакції.
- [ ] `npm run build` на backend і frontend, `npx vitest run` на frontend.
- [ ] `dist/` оновлений разом із `src/` (обидва репозиторії зберігають збірку в git).
- [ ] Коміт робиться вручну; у Jenkins не передбачай наявність `0_baseline`.
- [ ] Важливе для контексту зафіксовано в розділі 5 (див. нижче).

## 5. Фіксація контексту під час змін

**Правило:** кожна зміна в коді супроводжується коротким записом у цьому файлі — у розділі 3 (якщо це довготривале рішення/практика) і в лозі нижче (що саме зроблено й чому). Не відкладай «потім», бо після перерви найцінніше саме мотивування вибору.

Що записувати:

- **Чому** зміна потрібна (який баг/ризик/обмеження закриваємо), а не лише «що змінив файл»;
- **прийняте рішення й компроміс** (наприклад, fail-fast замість fallback; кеш із TTL замість запиту на кожен платіж);
- **що свідомо не зроблено** і чому (наступні кроки, відомі борги);
- **як перевіряв** (команди, mock-сценарії), щоб сценарій можна було відтворити без читання всього diff;
- **стан артефактів**: `dist/` перегенеровано, міграція застосована/ pending, коміт зроблено/ні.

Куди писати:

- `docs/ENGINEERING_NOTES.md` — архітектура, рішення, історія БД, context-лог (цей файл);
- `README.md` відповідного репо — те, що впливає на запуск/експлуатацію (ендпоїнти, env, скрипти, стан системи);
- `lxc_setup.md` — **не оновлювати** як актуальну інструкцію, він історичний (лишився лише з попередженням).

### Context-лог останніх змін

**2026-12-16 — безпека та власність (перший пріоритет)**

- `src/utils/jwt.ts` (новий), `authController.ts`, `middlewares/authMiddleware.ts`, `index.ts`: єдиний `getJwtSecret()`, жодних `secret`/`fallback_secret`; відсутній `JWT_SECRET` = вихід при старті. Раніше різні fallback-и в контролері й middleware означали, що токени не валідуються, якщо `.env` не завантажився.
- `subscriptionController.ts`: перевірка власника `walletId`/`categoryId` на create/update + повторна перевірка гаманця в `paySubscription` (захист від уже наявних підмінених даних).
- `creditController.ts`: порожній `catch` у `payCredit` замінено на логування + `500 { error: 'Failed to process credit payment' }`; валідаційні помилки лишаються `400`.
- Перевірка: `npm run build`, тимчасові mock-скрипти з підміною `prisma` (без дотику до реальної БД).

**2026-12-16 — `createBudget`**

- `budgetController.ts`: create перевіряє власника `categoryId` (системні категорії з `userId === null` дозволені) і `periodId`; update перевіряє `periodId`, бо інакше PUT обходив новий захист.
- `getCategoryAnalytics` тоді лишався без перевірки власника (витікала назва за відомим UUID); виправлено 17.12 — див. context-лог нижче.

**2026-12-16 — курси валют**

- `prisma/schema.prisma` + `migrations/20261216120000_add_currency_rates`: модель `CurrencyRate` (унікальна пара `from`/`to`, `fetchedAt`), SQL згенеровано Prisma 5.22, не вручну.
- `services/currencyService.ts`: пам'ять (4 год) → БД → Monobank → застаріла БД (≤24 год) → fallback; in-flight дедуплікація, таймаут 5 с, cooldown 5 хв; помилка персистентності не ламає відповідь.
- `subscriptionController.ts`: `convertAmount()` і `getDefaultCategoryId()` винесені **до** `$transaction` (жодного HTTP/зайвого запиту під блокуваннями); `payCredit` уже був поза транзакцією.
- `getUSDRatesMap()` тепер виводить EUR→USD через UAH — раніше EUR рахувався як 1 USD.
- `POST /api/currency/refresh` додано під `authenticate`; `GET /rates` віддає кеш без виклику провайдера.
- Стан: міграція локально **pending** і не додана в git; наявний локальний drift із зайвим записом `20260411000000_add_credit_history_fields` не чіпався. Коміт і деплой — за автором.

**2026-12-16 — документація**

- Створено цей файл як канонічний; README обох репозиторіїв переписані під поточний стан (MySQL, повний перелік ендпоїнтів/маршрутів, скрипти, `dist/`, Jenkins); у трьох копіях `lxc_setup.md` додано попередження, що це історична інструкція епохи PostgreSQL.
- Додано правило фіксувати контекст під час кожної зміни (розділ 5) — цей лог ведеться з того моменту.

**2026-12-16 — Link до планового платежу в формі транзакції (frontend)**

- `AddTransactionDialog.tsx`: прибрано автоматичне підставляння планового платежу при відкритті форми, зміні типу й зміні категорії. Раніше наявність планового платежу з такою самою категорією підміняла `Link`, суму й опис — заважала, коли потрібно було звичайну транзакцію.
- Тепер `plannedExpenseId: 'none'` завжди є дефолтом; вибір категорії змінює тільки категорію й не чіпає суму/опис/Link. Ручний вибір у полі Link і окремий потік «Pay Now» на сторінці Planned Expenses лишилися без змін.
- Оновлено тест у `TransactionsPage.test.tsx`: з асертованого автозаповнення на перевірку, що `None`, сума й опис порожні навіть за наявності планового платежу з цією категорією.
- Перевірка: `npx vitest run` — 3 файли / 15 тестів; `npm run build` (frontend) — успішно, `dist/` перегенеровано. Backend не змінювався.

**2026-12-16 — Decimal у Prisma**

- Усі `Float`-поля замінено: гроші → `Decimal @db.Decimal(18,2)`, `Transfer.exchangeRate` і `CurrencyRate.rate` → `(18,8)`, `Credit.interestRate` → `(5,2)`. Міграція `20261216150000_convert_money_to_decimal` згенерована Prisma зі схеми-до/схеми-після (не вручну) — це `ALTER TABLE ... MODIFY`, тобто конвертація наявних даних із округленням до 2 знаків для грошей.
- Чому: `Float` давав помилки округлення в балансах і сумах; для фінансів потрібна фіксована точність.
- Компроміс: арифметика в аналітиці й на межі API лишається на JS-числах (`toNumber`), бо контракт фронтенду — `number`; точність зберігається в БД, а Prisma `increment/decrement` отримує Decimal. Повний перехід на Decimal.js у бізнес-логіці — окрема задача.
- Додано `src/utils/decimal.ts` (`toNumber`, `toDecimal`, `decimalsToNumbers`) і middleware в `index.ts`, бо `Prisma.Decimal` серіалізується в JSON рядком і зламав би фронтенд. У контролерах виправлені всі місця, де Decimal потрапляв у `+ * / >` або унарний мінус.
- Свідомо не міняв frontend: API повертає ті самі number-поля. Міграцію **не застосовував** (pending), коміт і деплой лишаються за автором; спочатку має застосуватись `add_currency_rates`, бо нова міграція конвертує й нову колонку `CurrencyRate.rate`.
- Перевірка: `npx prisma validate`, `npx prisma generate`, `npm run build`, `prisma migrate diff` (старий→новий datamodel) і mock-скрипт: Decimal→number рекурсивно зі збереженням `Date`, курси з БД читаються як числа, аналітика кредитів без TypeError.

**2026-12-16 — тести для змінених частин**

- Backend: додано Vitest як dev-залежність, `vitest.config.mjs` і `npm test` / `npm run test:watch`. Замість тимчасових mock-скриптів тепер є 4 файли / 25 тестів у `tests/`:
  - `decimal.test.ts` — конвертація Decimal↔number, збереження `Date`, серіалізація відповіді, аналітика кредитів;
  - `currencyService.test.ts` — курси з БД як числа, mid-market Monobank + persist, fallback, крос-курс через UAH, похідні курси для аналітики;
  - `ownershipAndPayments.test.ts` — IDOR-перевірки підписок/бюджетів, Decimal у `paySubscription`, валідація й 500-обробка `payCredit`;
  - `analyticsAndJwt.test.ts` — суми гаманців, бюджетна/періодна аналітика з Decimal, fail-fast `JWT_SECRET`.
- Усі backend-тести юнитні: Prisma/HTTP мокуються через `vi.doMock`, реальна БД не використовується.
- Frontend: додано регресійний тест, що зміна категорії не підставляє Link і не перезаписує суму/опис (усього 3 файли / 16 тестів). У `src/test/setup.ts` додано pointer-capture polyfill для Radix, а в тестах TransactionsPage Radix Select замінено на native select — інакше jsdom не дає надійно емулювати вибір.
- Перевірка: backend `npm test` — 25/25; frontend `npx vitest run` — 16/16. README обох репозиторіїв оновлені (команди й кількість тестів). Комітів і застосування міграцій не робив.

**2026-12-17 — власність категорії в `getCategoryAnalytics`**

- `budgetController.ts`: раніше перевірялось лише `!category`, тому за відомим UUID чужої категорії можна було отримати її назву. Тепер перевірка як у `createBudget`: `userId === req.userId` або системна категорія `userId === null`; інакше `404 { error: 'Category not found' }` — 404 не розрізняє «немає» і «чужа».
- Суми й так фільтрувались по `req.userId`, але назва витікала; це був останній явний IDOR-шлях у переліку боргів.
- Додано 2 тести в `analyticsAndJwt.test.ts`: чужа категорія → 404 і budget-запит не виконується; системна категорія → 200 з порожніми даними.
- Перевірка: `npm run build`, `npm test` — 4 файли / 27 тестів. Frontend і БД не змінювались; коміт і деплой за автором.

**2026-12-17 — CORS за allowlist**

- `src/utils/cors.ts`: `CORS_ORIGIN` — список origin через кому (пробіли й кінцевий `/` нормалізуються); якщо змінної немає, лишається тільки `http://localhost:5173`. У `index.ts` замість `cors()` тепер `cors(getCorsOptions())` з явними методами й заголовками `Content-Type`/`Authorization`.
- Прод-origin від автора: `https://app.mywallet.pp.ua`. У коді не хардкодимо його — треба задати `CORS_ORIGIN` у `.env`/Jenkins; в README додано приклад і попередження, що дефолт локальний.
- Додано `tests/cors.test.ts`: дефолт, парсинг списку з trailing slash, зібрані options і реальний виклик middleware — ACAO виставляється тільки для дозволеного origin.
- Перевірка: `npm run build`, `npm test` — 5 файлів / 31 тест. Наступний пункт списку — rate limiting.

**2026-12-17 — rate limiting**

- Нова залежність `express-rate-limit@7` і `src/utils/rateLimit.ts`: global 1000, auth 10, currency refresh 30, платіжні ендпоїнти 60 запитів / 15 хв на IP. Ліміти перекриваються env-змінними `RATE_LIMIT_*`; відповідь `429 { error: 'Too many requests, please try again later.' }`, стандартні `RateLimit-*` заголовки.
- Застосовано: `POST /api/auth/register|login`, `POST /api/currency/refresh`, `POST /api/transactions`, `POST /api/transfers`, `POST /api/credits/:id/pay`, `POST /api/subscriptions/:id/pay`; глобальний ліміт — перед усіма роутами. `/me`, `/profile` і публічний `/currency/rates` не обмежені окремими лімітами.
- `TRUST_PROXY=1` увімкає `app.set('trust proxy', 1)` — на деплої за Nginx/балансувальником це обов'язково, інакше лічильник працює за IP проксі. Без проксі залишати вимкненим.
- Додано `tests/rateLimit.test.ts`: вичерпання кожного ліміту, незалежні IP, env-override, формат 429.
- Залишковий борг: лічильники in-memory на процес; для кількох реплік треба спільний store (Redis). README оновлено (env і Known Limitations).
- Перевірка: `npm run build`, `npm test` — 6 файлів / 35 тестів. Коміт і деплой за автором.

**2026-12-17 — серверний logout через `tokenVersion`**

- Схема: `User.tokenVersion Int @default(0)`; міграція `20261217100000_add_user_token_version` згенерована Prisma зі схеми-до/схеми-після — `ALTER TABLE User ADD COLUMN tokenVersion INTEGER NOT NULL DEFAULT 0`. Не застосовувалась, як і дві попередні.
- `authController`: `register`/`login` підписують `{ userId, tokenVersion }`; новий `logout` (за `authenticate`) робить `increment: 1`. `authMiddleware` став async: після `jwt.verify` робить `findUnique` користувача й відхиляє 401, якщо версія не збігається або юзера немає. Токени без поля `tokenVersion` (видані до міграції) інтерпретуються як `0`, щоб не розлогинити всіх на деплої.
- Вибір моделі свідомий: один logout закриває **всі** сесії користувача; per-device revocation потребувала б окремого store `jti`. Побічний ефект — один додатковий DB-запит на кожен авторизований запит.
- Frontend: `authApi.logout()` викликається перед локальним очищенням; `clearToken()` у `finally`, тож навіть при помилці API юзер виходить з UI. `AuthContextType.logout` став `Promise<void>`, `Layout` чекає його перед навігацією.
- Додано `tests/authTokenVersion.test.ts`: збіг версії, stale token, legacy token без версії, відсутній юзер, payload нового токена, increment на logout і 401 без юзера.
- Перевірка: `npx prisma validate`, `npx prisma generate`, backend `npm run build` і `npm test` — 7 файлів / 42 тести; frontend `npx vitest run` — 16/16 і `npm run build` (dist перегенеровано). Коміт і деплой за автором.

## 6. Корисні шляхи

- `myWalletBackend/prisma/schema.prisma` — єдина правда про структуру БД.
- `myWalletBackend/prisma/migrations/` — історія змін (baseline локальний, не в git).
- `myWalletBackend/docs/ENGINEERING_NOTES.md` — цей файл.
- `myWalletBackend/README.md` / `myWallet/README.md` — запуск, скрипти, ендпоїнти/маршрути, поточний стан.
- `myWallet/src/app/services/api.ts` — контракт фронтенд ↔ API.
- `lxc_setup.md` (у трьох копіях) — застаріла інструкція епохи PostgreSQL, не використовувати як актуальну.
