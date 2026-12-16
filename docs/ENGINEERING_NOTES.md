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
- `20261216120000_add_currency_rates` — таблиця `CurrencyRate` (курси валют).

Станом на 16.12.2026 остання міграція ще **не застосована локально** (`migrate status` показує pending) і не додана в git — коміт і деплой робить автор вручну.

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
- Гроші досі зберігаються як `Float` (`Wallet.balance`, `Transaction.amount`, `Credit.*`) — відомий борг; для нових грошових полів розглядай `Decimal`, а не `Float`.

### Безпека та власність

- `JWT_SECRET` обов'язковий у всіх середовищах: `src/utils/jwt.ts:getJwtSecret()`, fail-fast при старті в `index.ts`. Жодних fallback-секретів більше не додавай — раніше різні значення в контролері й middleware робили всі токени невалідними.
- Кожен чужий ідентифікатор у запиті (`walletId`, `categoryId`, `periodId`, `creditId`, `subscriptionId`) має перевірятися на `userId` **до** будь-якої зміни даних. Системні категорії з `userId === null` дозволені.
- Кожен `catch` має віддати відповідь (порожній `else` у `payCredit` раніше «вішав» запит).
- Токен лежить у `localStorage` (`mywallet_token`), logout тільки клієнтський; CORS і rate limiting — відомі борги.

### Фронтенд

- API-база: `VITE_API_BASE` або `http://localhost:4000/api`; контракт — `myWallet/src/app/services/api.ts`.
- Глобальний стан розділений на доменні контексти в `AppContext.tsx`; логін робить 12 паралельних запитів, кожна мутація підтягує 3–5 ендпоінтів. Не додавай новий стан у моноліт без потреби.
- Тести: `npx vitest run` (3 файли / 15 тестів). На backend `npm test` — заглушка, використовуй тимчасові mock-скрипти або додавай справжні тести.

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
- Свідомо не чіпав `getCategoryAnalytics` — там перевіряється лише існування категорії, витікає хіба назва за відомим UUID (суми фільтруються по `req.userId`).

**2026-12-16 — курси валют**

- `prisma/schema.prisma` + `migrations/20261216120000_add_currency_rates`: модель `CurrencyRate` (унікальна пара `from`/`to`, `fetchedAt`), SQL згенеровано Prisma 5.22, не вручну.
- `services/currencyService.ts`: пам'ять (4 год) → БД → Monobank → застаріла БД (≤24 год) → fallback; in-flight дедуплікація, таймаут 5 с, cooldown 5 хв; помилка персистентності не ламає відповідь.
- `subscriptionController.ts`: `convertAmount()` і `getDefaultCategoryId()` винесені **до** `$transaction` (жодного HTTP/зайвого запиту під блокуваннями); `payCredit` уже був поза транзакцією.
- `getUSDRatesMap()` тепер виводить EUR→USD через UAH — раніше EUR рахувався як 1 USD.
- `POST /api/currency/refresh` додано під `authenticate`; `GET /rates` віддає кеш без виклику провайдера.
- Стан: міграція локально **pending** і не додана в git; наявний локальний drift із зайвим записом `20260411000000_add_credit_history_fields` не чіпався. Коміт і деплой — за автором.

**2026-12-16 — документація**

- Створено цей файл як канонічний; README обох репозиторіїв переписані під поточний стан (MySQL, повний перелік ендпоїнтів/маршрутів, скрипти, `dist/`, Jenkins); у трьох копіях `lxc_setup.md` додано попередження, що це історична інструкція епохи PostgreSQL.

## 6. Корисні шляхи

- `myWalletBackend/prisma/schema.prisma` — єдина правда про структуру БД.
- `myWalletBackend/prisma/migrations/` — історія змін (baseline локальний, не в git).
- `myWalletBackend/docs/ENGINEERING_NOTES.md` — цей файл.
- `myWalletBackend/README.md` / `myWallet/README.md` — запуск, скрипти, ендпоїнти/маршрути, поточний стан.
- `myWallet/src/app/services/api.ts` — контракт фронтенд ↔ API.
- `lxc_setup.md` (у трьох копіях) — застаріла інструкція епохи PostgreSQL, не використовувати як актуальну.
