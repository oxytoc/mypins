# AGENTS.md — self-pins

Персональный сайт фотографа: публичное портфолио (masonry-лента, SSR/SEO) + приватные клиентские галереи по ссылке и 4-значному PIN.
Стек: Kotlin 2.4 / Ktor 3.1.2 / Exposed / MinIO / PostgreSQL 17 — backend; Angular 21 SSR / Taiga UI 5.15 — frontend.

## Карта репозитория

- `backend/` — Ktor API; слои `routes → service → repository`; DI Koin (`di/Modules.kt`)
- `frontend/` — Angular 21 standalone + SSR; signals; i18n RU/EN (`src/locale/`)
- `api-spec/openapi.yaml` — контракт API (source of truth для DTO)
- `Makefile` / `docker-compose.yml` / `nginx.conf` — инфраструктура и запуск
- `wiki/` — детальные документы; читать только сработавшие файлы (таблица ниже)

## Маршрутизация контекста — читать wiki/ перед задачей

| Задача | Файл для чтения |
|---|---|
| Планирование/проектирование API, контракты, синхронизация фронт↔бэк (Planner/Architect) | `wiki/architecture-and-contracts.md` (code-style НЕ читать) |
| Написание/ревью Frontend-кода (Worker/Reviewer) | `wiki/front-code-style.md` |
| Написание/ревью Backend-кода (Worker/Reviewer) | `wiki/back-code-style.md` |
| SQL-миграции, запросы, БД / файлы в MinIO | `wiki/db-and-storage.md` |
| Сборка, тесты, линтеры, окружение | `wiki/commands-and-ci.md` |

## Правила

- Грузить только сработавшие файлы; не читать всю wiki в контекст.
- Файлы создавать/править ПОСЛЕДОВАТЕЛЬНО (по одному вызову записи за шаг), не параллельно:
  одновременная запись нескольких файлов приводит к ошибке лимита вывода.
- Сабагенты — то же правило: запускать одного и ждать его выполнения; пока сабагент
  работает, ничего не генерировать (никаких параллельных записей и действий).
- Backend-задача с данными: `back-code-style.md` + `db-and-storage.md` вместе.
- Изменение API: в том же коммите обновить `api-spec/openapi.yaml` и раздел контрактов в wiki.
- Dev-админ: env `ADMIN_EMAIL`/`ADMIN_PASSWORD` (дефолты в `AppConfig.kt`, backend/config).