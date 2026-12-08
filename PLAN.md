# self-pins — Plan

Перепланировка Pinterest-клона (PinMe) в персональный сайт фотографа: публичное портфолио + приватные клиентские галереи по PIN-коду. ТЗ — в `SPEC.md`.

## Стек (сохраняется)

| Component | Technology |
|-----------|-----------|
| Backend | Kotlin 2.4.0, JDK 26, Gradle 9.6.1 |
| Framework | Ktor 3.1.2 |
| ORM | Exposed + HikariCP |
| DI | Koin |
| Serialization | kotlinx-serialization + kotlinx-datetime |
| Auth | Ktor Sessions (HMAC HttpOnly cookie, SameSite=Lax) + at.favre.lib:bcrypt |
| Frontend | Angular 21 (standalone, SSR, i18n RU/EN) |
| UI Kit | Taiga UI 5.15 (Signals, ReactiveForms) |
| SSR Node | Express 5 + http-proxy-middleware |
| SSR mocks | @ng-web-apis/universal |
| Database | PostgreSQL 17 |
| Object storage | MinIO (presigned URLs, thumbnailator для thumbs) |
| Proxy (prod) | Nginx |
| Dev infra | Docker Compose + Colima |

## Целевая схема БД

### users (единственный фотограф)
```sql
CREATE TABLE users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL
);
```

### galleries
```sql
CREATE TABLE galleries (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id    UUID NOT NULL REFERENCES users(id),
  slug        VARCHAR(120) NOT NULL UNIQUE,
  title       VARCHAR(100) NOT NULL,
  description TEXT,
  is_private  BOOLEAN NOT NULL DEFAULT false,
  pin_code    VARCHAR(255),            -- bcrypt-хэш 4-значного PIN
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

### photos
```sql
CREATE TABLE photos (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gallery_id   UUID NOT NULL REFERENCES galleries(id) ON DELETE CASCADE,
  original_key TEXT NOT NULL,          -- ключ в MinIO: photos/{uuid}.{ext}
  thumb_key    TEXT NOT NULL,          -- ключ в MinIO: thumbs/{uuid}.jpg
  width        INT,
  height       INT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX photos_created_at_id_idx ON photos (created_at DESC, id DESC);
CREATE INDEX photos_gallery_id_idx ON photos (gallery_id);
```

Миграция (SchemaMigrator, идемпотентно при старте): `DROP TABLE IF EXISTS pin_saves, pins, boards`, `ALTER TABLE users DROP COLUMN IF EXISTS username`, затем `SchemaUtils.create(...)`.

## API Endpoints (целевые)

### Public
| Method | Path | Description |
|--------|------|-------------|
| POST   | /api/auth/login | Логин фотографа |
| POST   | /api/auth/logout | Логаут |
| GET    | /api/auth/me | Текущий пользователь |
| GET    | /api/galleries/public?cursor= | Лента публичных фото (курсорная пагинация, keyset по created_at+id) |
| GET    | /api/galleries/{slug} | Метаданные галереи + hasAccess |
| POST   | /api/galleries/{slug}/access | Проверка PIN → кука GalleryAccessSession (7 дней) |
| GET    | /api/galleries/{slug}/photos | Фото галереи (403 без доступа) |
| GET    | /api/media/{key} | Раздача объектов MinIO (immutable-кэш) |

### Admin (сессия)
| Method | Path | Description |
|--------|------|-------------|
| GET/POST | /api/admin/galleries | Список / создание галерей |
| PUT/DELETE | /api/admin/galleries/{id} | Изменение / удаление (каскадное удаление фото из MinIO) |
| POST | /api/admin/photos/presign | Presigned PUT URL для прямой загрузки в MinIO |
| POST | /api/admin/photos/commit | stat → thumb (thumbnailator 300px JPEG) → БД → PhotoResponse |
| DELETE | /api/admin/photos/{id} | Удаление фото + объектов MinIO |

## Ключевые проектные решения

- **Курсор**: opaque-строка `"<ms>:<uuid>"` (createdAt+id); `nextCursor: null` = конец ленты.
- **PIN-кука**: `GalleryAccessSession(ids: List<String>)`, HMAC тем же секретом, maxAge 7 дней.
- **PIN-хранение**: bcrypt-хэш в `pin_code`; в API отдаётся только `hasPinCode`; пустое поле в форме редактирования = не менять.
- **Thumbs**: всегда JPEG (`thumbs/{uuid}.jpg`, 300px по ширине, quality 0.85). WebP не поддерживается thumbnailator — загрузка только jpg/jpeg/png/gif.
- **/api/media публичный** (UUID-as-capability, негадаемые ключи).
- **commit синхронный** (Dispatchers.IO) — без фонового поллинга; пофайловый прогресс в UI.
- **Admin-сид**: из env `ADMIN_EMAIL`/`ADMIN_PASSWORD` при старте, если пользователя нет.
- **Auth-гард**: `AuthService.ready(): Promise<boolean>` + functional guard на `/admin/*`.
- **pathRewrite в server.ts** (`'^/': '/api/'`) — рабочий (mount срезает префикс, rewrite возвращает), не «чинить».

## Implementation Stages (статус на 2026-12-05)

### ✅ Stage 0: Docs & infra
- SPEC.md, docker-compose (+ production-профиль nginx), README, openapi.yaml (все эндпоинты), Makefile.

### ✅ Stage 1: Backend DB schema
- SchemaMigrator, UserRepository, GalleryRepository, PhotoRepository.

### ✅ Stage 2: Backend models/services/storage
- Gallery/Photo модели и сервисы (курсорная пагинация), ImageProcessor.thumbnail, MinioStorage, thumbnailator.

### ✅ Stage 3: Backend auth & seed
- AuthRoutes, AdminSeeder, SessionHelpers (владелец проходит hasGalleryAccess), GalleryAccessSession, AppConfig ADMIN_*.

### ✅ Stage 4: Backend routes
- GalleryRoutes (public/access/photos), AdminRoutes (CRUD + presign/commit/delete), MediaRoutes, Application.kt.

### ✅ Stage 5: Frontend cleanup & services
- entities/gallery + entities/photo (presign/commit/upload с прогрессом), AuthService.ready(), auth guard с returnUrl.

### ✅ Stage 6: Frontend public pages
- Home + infinite scroll (IntersectionObserver), /gallery/:slug с PIN-формой и noindex.

### ✅ Stage 7: Frontend admin & SEO
- Админ-страницы (список, форма с PIN, очередь мультизагрузки), i18n RU/EN (36/36), app.spec.ts.

---

## Remaining Work (актуальный план, 2026-12-05)

Код функционально готов, но не проверен end-to-end. Обнаружены баги интеграции.
Порядок этапов обязателен: сначала фиксы, потом E2E-прогон, потом тесты.

### ✅ Phase A: Баги интеграции (выполнено 2026-12-05, сабагент + ревью Commander)

- [x] **A1. Ссылка на галерею из ленты** — `gallerySlug` добавлен в `PhotoResponse` (backend), все запросы PhotoRepository джоинят Galleries, openapi.yaml обновлён, главная линкует `/gallery/{photo.gallerySlug}`.
- [x] **A2. Login игнорирует returnUrl** — login.component читает `returnUrl` с защитой от open-redirect (только относительный путь, не `//`).
- [x] **A3. `console.log` удалён** из gallery.service.ts.

Верификация: `compileKotlin` — BUILD SUCCESSFUL, `npm run build` — успешно, `npm test` — 2/2, prettier — чисто.

### 🟠 Phase B: E2E-прогон основного флоу (ручная проверка, человек)

Полный цикл, который подтвердит, что «главная пустая» — это просто пустая БД:

1. `make infra && make backend && make frontend`
2. Логин env-админом → создать **публичную** галерею → загрузить 5+ фото → проверить masonry на главной и infinite scroll.
   - [x] B0. Фикс E2E-багов (2026-12-05): реализован `GET /api/admin/galleries/{id}` (404 на странице галереи); в форму создания добавлен выбор фото (tuiInputFiles, очередь presign→PUT→commit, прогресс, частичный сбой не блокирует); форма отцентрована; openapi + wiki contracts обновлены; i18n RU добавлен.
3. Создать **приватную** галерею с PIN → в инкогнито открыть `/gallery/{slug}` → PIN-форма → доступ по куке → фото видны; noindex в head.
4. Клик по фото на главной → корректный переход в галерею (после A1).
5. Клик «Galleries» без сессии → /login?returnUrl=… → после входа Landing на админ-список (после A2).
6. Проверка thumbs в MinIO (`thumbs/{uuid}.jpg`), удаление фото/галереи каскадно чистит MinIO.
7. SSR: view-source главной содержит `<img>`.

### 🟡 Phase C: Тесты

- [ ] Backend: тесты GalleryService (slug, PIN normalize/verify), PhotoService.publicFeed (курсор, без приватных), AuthRoutes (login/me 401). Сейчас тестов нет вообще.
- [ ] Frontend: specs на GalleryService/PhotoService, home (пустое состояние, пагинация), gallery (PIN-флоу).
- [ ] `make prod` (nginx-профиль) — smoke по прод-сборке.

### 🟢 Phase D: Полировка (по желанию)

- Пустая главная: добавить дружелюбный empty-state (сейчас «No photos published yet» — ок, но можно ссылку на логин для фотографа).
- Проверка лимита размера файла на бэкенде (presign) — сейчас только клиентский фильтр 10 MB.
- Ревью security: SameSite/Secure куки в проде, CORS через nginx.

## Verification

1. `make infra` → `make backend` → `make frontend`.
2. Логин env-админом, создание приватной галереи (PIN), мультизагрузка, thumbs в MinIO.
3. Публичная лента: masonry + infinite scroll без дублей.
4. Инкогнито: PIN-форма → доступ по куке; noindex в head.
5. SSR: view-source главной содержит `<img>`, title self-pins.
6. `npm test` — зелёный.
