# self-pins

Персональный сайт фотографа: публичное портфолио (masonry-лента, SSR/SEO) + приватные клиентские галереи по ссылке и 4-значному PIN-коду.

## Стек

| Компонент | Технология |
|-----------|-----------|
| Backend | Kotlin 2.4.0, JDK 26, Ktor 3.1.2 |
| ORM | Exposed + HikariCP |
| Auth | Ktor Sessions (HMAC HttpOnly-кука) + bcrypt |
| Frontend | Angular 21 (standalone, SSR, i18n RU/EN) |
| UI Kit | Taiga UI 5.15 |
| Database | PostgreSQL 17 |
| Object storage | MinIO (presigned URLs, thumbnailator для thumbs) |
| Proxy (prod) | Nginx |

## Быстрый старт

### Зависимости

- JDK 26
- Node.js 20+
- Docker + Docker Compose (macOS: Colima)

#### macOS (Colima)

```bash
brew install colima docker docker-compose
colima start --cpu 4 --memory 8 --disk 40
```

Colima нужно запускать **перед** `make infra`. Если Colima уже установлен — просто `colima start`.

---

### Dev режим

Запуск инфраструктуры (PostgreSQL, MinIO) в Docker:

```bash
make infra
```

Бэкенд и фронтенд запускаются **отдельно** — в каждом своём терминале:

```bash
# Терминал 1 — бэкенд
make backend

# Терминал 2 — фронтенд (собирает + запускает SSR)
make frontend
```

Админ создаётся автоматически при старте бэкенда из переменных окружения:

```
ADMIN_EMAIL, ADMIN_PASSWORD   # см. Makefile / docker-compose
```

| Сервис | URL |
|--------|-----|
| Frontend | http://localhost:4000 |
| Backend API | http://localhost:8080/api/health |
| MinIO Console | http://localhost:9001 (minioadmin / minioadmin) |

---

### База данных и миграции

Миграция выполняется **автоматически при каждом старте бэкенда** (`SchemaMigrator.migrate()`)
и идемпотентна — отдельные команды для миграции не нужны:

- создаёт таблицы `users`, `galleries`, `photos`, если их нет;
- добавляет колонки карточек галерей: `cover_photo_id` (FK → `photos`, `ON DELETE SET NULL`)
  и `sort_order` (порядок на главной); создаёт индекс `(sort_order, id)`;
- одноразово проставляет `sort_order` существующим галереям (по дате создания),
  пока порядок ни разу не менялся админом;
- удаляет legacy-таблицы Pinterest-клона (`pins`, `boards`, `pin_saves`), если они остались.

После миграции `AdminSeeder` создаёт админа, если его ещё нет, из env
`ADMIN_EMAIL` / `ADMIN_PASSWORD` (дефолты: `admin@selfpins.local` / `admin123`).

#### Запуск с существующей базой (данные сохраняются)

```bash
colima start        # macOS, если Colima ещё не запущен
make infra          # PostgreSQL + MinIO (volume-ы подхватываются существующие)
make backend        # миграция применится сама при старте
```

#### Запуск с чистой базой

```bash
make clean          # docker compose down -v: удаляет volume-ы pgdata И miniodata
make infra
make backend        # схема создастся с нуля, админ засиется из env
```

> **Внимание:** `make clean` удаляет не только БД (галереи, пользователи, PIN),
> но и все загруженные файлы в MinIO. Восстановить их нельзя.

Сбросить только БД, сохранив файлы MinIO (например, чтобы пересоздать схему):

```bash
docker compose down
docker volume ls                          # найти volume pgdata (префикс = имя каталога проекта)
docker volume rm self-gallery-app_pgdata  # имя из вывода выше
make infra && make backend
```

Учётные данные БД/MinIO для локального подключения — в `docker-compose.yml`
(`pinterest / pinterest_dev`, `minioadmin / minioadmin`); переопределяются env
`DB_URL`, `DB_USER`, `DB_PASSWORD`, `MINIO_*` (см. `backend/config/AppConfig.kt`).

---

### Production сборка

```bash
make prod
```

Собирает Docker-образы backend и frontend, запускает всё через Docker Compose с Nginx на порту 80.

| Сервис | URL |
|--------|-----|
| App (Nginx) | http://localhost:80 |

---

## Makefile команды

| Команда | Описание |
|---------|----------|
| `make infra` | Запустить инфраструктуру (PostgreSQL, MinIO) |
| `make backend` | Запустить бэкенд локально (Gradle) |
| `make frontend` | Собрать и запустить фронтенд SSR |
| `make prod` | Production сборка (Docker Compose + Nginx) |
| `make stop` | Остановить инфраструктуру |
| `make clean` | Остановить и удалить volume-ы |

---

## Структура проекта

```
self-pins/
├── backend/            # Kotlin/Ktor
├── frontend/           # Angular 21 (SSR)
├── api-spec/           # OpenAPI спецификация
├── docker-compose.yml
├── nginx.conf
└── Makefile
```
