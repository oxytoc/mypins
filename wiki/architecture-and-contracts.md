# Архитектура и контракты

Для Planner/Architect и синхронизации фронт↔бэк. Code-style — в `front-/back-code-style.md`.

## Структура репозитория

```
backend/src/main/kotlin/com/selfgallery/app/
├── config/          AppConfig (env + дефолты), единственный источник констант
├── di/Modules.kt    Koin-модули (single: GalleryService, PhotoService)
├── infrastructure/  DatabaseFactory, SchemaMigrator, MinioStorage, ImageProcessor, AdminSeeder
├── model/           @Serializable DTO (Auth, Gallery, Photo, Upload, User) + доменные модели
├── repository/      Exposed-таблицы и object-репозитории (Users, Galleries, Photos)
├── routes/          тонкие контроллеры + SessionHelpers, HealthRoutes
└── service/         GalleryService, PhotoService — бизнес-логика
frontend/src/app/
├── entities/        auth|gallery|photo|user — модели TS + сервисы HttpClient (thin)
├── pages/           home|login|gallery|admin|main — standalone-компоненты
└── shared/          auth.guard.ts, taiga.module.ts
api-spec/openapi.yaml  — контракт API v1, базовый URL /api
```

DTO нигде не генерируются: контракты заданы в `openapi.yaml`, дублируются руками в
`model/*.kt` (@Serializable) и `entities/*.model.ts`. **Правило:** изменение формы ответа/
запроса = правка `openapi.yaml` + backend-модели + frontend-модели одним коммитом.

## Правила REST API (Ktor 3)

- Все ручки под префиксом `/api/`; версии нет — Breaking change только через явное
  согласование и обновление `openapi.yaml` (major-версия в `info.version`).
- JSON: `ContentNegotiation { json() }` + `kotlinx.serialization`; DTO-классы `@Serializable`.
  Поля в camelCase; даты — ISO-8601 строки (`createdAt.toString()`).
- **Единый формат ошибок:** `StatusPages` + типизированные доменные исключения.
  Тело ошибки всегда `{"error": "<message>"}`. Коды: 400 валидация, 401 нет сессии/PIN,
  403 нет доступа к приватной, 404 не найдено, 415 неподдерживаемый тип, 413 oversized.
  Никаких `try-catch` в роутах с ручным `respond` — только `throw` доменного исключения.
- **Пагинация** — только курсорная (keyset): запрос `?cursor=<opaque>`, ответ
  `{items, nextCursor}`; `nextCursor: null` = конец. Курсор фото-ленты — `"<epochMillis>:<uuid>"`.
  Offset/limit-пагинация запрещена (дубли при вставке новых фото).
  Курсор карточек галерей (`/api/galleries/cards`) — `"<sortOrder>:<uuid>"`, keyset по
  `(sort_order, id)` ASC; порядок задаётся админом (`PUT /api/admin/galleries/order`),
  админский список отсортирован так же. Обложка карточки — выбранное фото
  (`cover_photo_id`, FK `ON DELETE SET NULL`), fallback — последнее фото галереи;
  резолв батчами (`findByIds` + `findByGalleryIds`), без N+1.
- **Авторизация:**
  - Фотограф: `UserSession` в HMAC HttpOnly-куке (`SameSite=Lax`, path `/`), Ktor Sessions.
    Все `/api/admin/*` закрыты интерсептором в `AdminRoutes` (401 без сессии).
  - Клиент: `GalleryAccessSession(ids)` — отдельная кука на 7 дней, выдаётся после верного PIN.
  - Публичные ручки (`/api/galleries/public`, `/api/media/{key}`) без авторизации:
    media-ключи — UUID-as-capability, негадаемые.
- Лимиты: фото ≤ `UPLOAD_MAX_SIZE_MB` (10), типы только `image/jpeg|png|gif`.

## Текущий контракт (сверка с openapi.yaml)

| Метод и путь | Назначение |
|---|---|
| GET `/api/health` | health-check |
| POST `/api/auth/login` / `/api/auth/logout`, GET `/api/auth/me` | сессия фотографа |
| GET `/api/galleries/public?cursor=` | лента фото из публичных галерей |
| GET `/api/galleries/cards?cursor=` | карточки публичных галерей для главной (обложка + название + описание) |
| GET `/api/galleries/{slug}` | метаданные + `hasAccess` |
| POST `/api/galleries/{slug}/access` | проверка PIN → кука доступа |
| GET `/api/galleries/{slug}/photos` | фото галереи (403 без доступа) |
| GET/POST `/api/admin/galleries`, GET/PUT/DELETE `/api/admin/galleries/{id}` | CRUD галерей |
| PUT `/api/admin/galleries/{id}/cover` | обложка галереи (`coverPhotoId: null` = сброс, auto-fallback) |
| PUT `/api/admin/galleries/order` | порядок карточек (drag-and-drop), `sort_order` = индекс в `ids` |
| POST `/api/admin/photos/presign` → PUT в MinIO → POST `/api/admin/photos/commit` | загрузка |
| DELETE `/api/admin/photos/{id}` | удаление фото + объектов |
| GET `/api/media/{key}` | раздача originals/thumbs, `Cache-Control: immutable, 1y` |

Известные дыры контракта: дыра с фото-ссылкой закрыта (Phase A1): `PhotoResponse` содержит
`gallerySlug`, главная линкует `/gallery/{slug}` вместо `/gallery/{galleryId}`.
Дыра с `GET /api/admin/galleries/{id}` закрыта (Phase B fix): ручка реализована в
`AdminRoutes`, отдаёт галерею только владельцу (иначе 404).

## Медиафайлы: MinIO + Thumbnailator

- Бакет один (`MINIO_BUCKET`, дефолт `pinme-images`), префиксы `photos/` (оригиналы) и
  `thumbs/` (превью). Ключи: `photos/{uuid}.{jpg|png|gif}`, `thumbs/{uuid}.jpg`.
- Загрузка — трёхшаговый presign-флоу (файл не проходит через Ktor):
  1. `POST /api/admin/photos/presign {contentType}` → `{uploadUrl, key}` (PUT URL на 15 мин);
  2. браузер PUT-ит файл напрямую в MinIO;
  3. `POST /api/admin/photos/commit {galleryId, key}` → Ktor: `stat` (размер/существование) →
     скачать → `ImageProcessor.inspect` (формат+размеры) → `ImageProcessor.thumbnail`
     (JPEG 300px, q0.85) → upload thumb → INSERT в `photos`.
- Отдача — только через `/api/media/{key}` (паттерн ключей валидируется
  `ImageProcessor.MEDIA_KEY_PATTERN`), immutable-кэш. Прямые presigned-URL на чтение не даём.
- Удаление галереи/фото каскадно чистит MinIO (best-effort после DELETE из БД).