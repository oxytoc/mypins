# Команды и верификация

Сборка, тесты, окружение — для Worker/Reviewer при проверке.

## Требования

JDK 26; Node.js 20+ (npm 11); Docker + Docker Compose (macOS — Colima: `colima start`
перед `make infra`).

## Инфра и dev-запуск

| Команда | Что делает |
|---|---|
| `make infra` | postgres + minio через docker compose |
| `make backend` | `cd backend && ./gradlew run` (API :8080) |
| `make frontend` | `cd frontend && npm run build && npm run serve:ssr:frontend` (SSR :4000) |
| `make prod` | docker compose --profile production (nginx :80) |
| `make stop` / `make clean` | стоп инфраструктуры / с удалением volume-ов |

Бэкенд и фронтенд — в отдельных терминалах. URL: frontend http://localhost:4000,
backend http://localhost:8080/api/health, MinIO console http://localhost:9001
(minioadmin / minioadmin).

## Backend

- `./gradlew run` — запуск; `./gradlew build` — компиляция; `./gradlew test` — тесты
  (17 тестов: CardsCursorTest + ApiRoutesTest, зелёные на 2026-12-08).
- Линтеры/форматтеры (ktlint, spotless) не настроены; стиль — по `back-code-style.md`.

## Frontend

- `npm ci` — установка; `npm run build` — SSR-сборка (`@angular/build:application`,
  outputMode server); `npm run serve:ssr:frontend` — запуск собранного SSR (:4000).
- `npm start:en` / `npm start:ru` — dev-server с прокси `proxy.conf.js` (`/api` → :8080).
- `npm test` — юнит-тесты (Vitest через `@angular/build:unit-test`).
- `npm run extract-i18n` — обновить `src/locale/messages.xlf` после добавления `i18n="@@key"`.
- Prettier: `npx prettier --write <files>` (конфиг `.prettierrc`); ESLint отсутствует.

## i18n

sourceLocale `en`, локали `ru` (`messages.ru.xlf`). Сборка под локаль:
`ng build --configuration=ru|en`.

## Переменные окружения (backend, см. `AppConfig.kt`)

| Переменная | Дефолт |
|---|---|
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | `admin@mypins.local` / `admin123` |
| `DB_URL` / `DB_USER` / `DB_PASSWORD` | `jdbc:postgresql://localhost:5432/mypins` / `mypins` / `mypins_dev` |
| `SESSION_SECRET` | dev-дефолт (≥32 символа) |
| `MINIO_ENDPOINT` / `MINIO_ACCESS_KEY` / `MINIO_SECRET_KEY` | `http://localhost:9000` / `minioadmin` / `minioadmin` |
| `UPLOAD_MAX_SIZE_MB` | 10 |

## CI

CI-конфигурация (GitHub Actions и т.п.) в репозитории отсутствует. Чеклист верификации
перед PR:

1. `make infra` → `make backend` → `make frontend`.
2. Логин админом → создание публичной галереи → загрузка фото → лента на главной работает.
3. Приватная галерея + PIN: инкогнито, PIN-форма, `noindex` в head.
4. `./gradlew build` и `npm test` — зелёные.