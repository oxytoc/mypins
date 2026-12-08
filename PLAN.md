# mypins — Plan

Персональный сайт фотографа: публичное портфолио (лента карточек галерей, SSR/SEO) +
приватные клиентские галереи по ссылке и 4-значному PIN. ТЗ — в `SPEC.md`.

История: перепланировка Pinterest-клона (PinMe) → «self-pins» → **mypins**
(ренейм 2026-12-08: пакет `com.mypins.app`, БД `mypins`/`mypins_dev`,
бакет `mypins-images`, админ `admin@mypins.local`, каталог репозитория `mypins/`).

## Стек

| Component | Technology |
|-----------|-----------|
| Backend | Kotlin 2.4.0, JDK 26, Gradle 9.6.1, пакет `com.mypins.app` |
| Framework | Ktor 3.1.2 |
| ORM | Exposed + HikariCP |
| DI | Koin |
| Serialization | kotlinx-serialization + kotlinx-datetime |
| Auth | Ktor Sessions (HMAC HttpOnly cookie, SameSite=Lax) + at.favre.lib:bcrypt |
| Frontend | Angular 21 (standalone, SSR, i18n RU/EN) |
| UI Kit | Taiga UI 5.15 (Signals, ReactiveForms) |
| SSR Node | Express 5 + http-proxy-middleware |
| Database | PostgreSQL 17 (БД `mypins`, юзер `mypins`/`mypins_dev`) |
| Object storage | MinIO (бакет `mypins-images`, presigned URLs, thumbnailator) |
| Proxy (prod) | Nginx |
| Dev infra | Docker Compose + Colima |

## Схема БД (текущая)

### users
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
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id        UUID NOT NULL REFERENCES users(id),
  slug            VARCHAR(120) NOT NULL UNIQUE,
  title           VARCHAR(100) NOT NULL,
  description     TEXT,
  is_private      BOOLEAN NOT NULL DEFAULT false,
  pin_code        VARCHAR(255),           -- bcrypt-хэш 4-значного PIN
  cover_photo_id  UUID REFERENCES photos(id) ON DELETE SET NULL,
  sort_order      INTEGER NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX galleries_sort_order_id_idx ON galleries (sort_order, id);
```

### photos
```sql
CREATE TABLE photos (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gallery_id   UUID NOT NULL REFERENCES galleries(id) ON DELETE CASCADE,
  original_key TEXT NOT NULL,             -- photos/{uuid}.{ext}
  thumb_key    TEXT NOT NULL,             -- thumbs/{uuid}.jpg
  width        INT,
  height       INT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX photos_created_at_id_idx ON photos (created_at DESC, id DESC);
CREATE INDEX photos_gallery_id_idx ON photos (gallery_id);
```

Миграция (`SchemaMigrator`, идемпотентна при старте): DROP legacy-таблиц
(`pin_saves`, `pins`, `boards`), DROP `users.username`, `SchemaUtils.create(...)`,
затем идемпотентные ALTER для `cover_photo_id`/`sort_order` + FK + индекс,
и backfill `sort_order` по `created_at DESC` (guard: только пока все `sort_order=0`;
форма с коррелированным COUNT — совместима и с H2, где тесты гоняются).

## API Endpoints (source of truth — `api-spec/openapi.yaml`)

### Public
| Method | Path | Description |
|--------|------|-------------|
| GET    | /api/health | health-check |
| POST   | /api/auth/login · /api/auth/logout · GET /api/auth/me | сессия фотографа |
| GET    | /api/galleries/cards?cursor= | лента карточек галерей для главной (обложка + title + description), keyset `(sort_order, id)` ASC, курсор `"<sortOrder>:<uuid>"` |
| GET    | /api/galleries/public?cursor= | фото-лента публичных галерей, keyset `(created_at, id)`, курсор `"<epochMillis>:<uuid>"` (на фронте не используется — главная на cards) |
| GET    | /api/galleries/{slug} | метаданные галереи + hasAccess |
| POST   | /api/galleries/{slug}/access | проверка PIN → кука GalleryAccessSession (7 дней) |
| GET    | /api/galleries/{slug}/photos | фото галереи (403 без доступа) |
| GET    | /api/media/{key} | раздача originals/thumbs (UUID-as-capability, immutable-кэш 1y) |

### Admin (сессия)
| Method | Path | Description |
|--------|------|-------------|
| GET/POST | /api/admin/galleries | список (sort_order ASC) / создание |
| GET/PUT/DELETE | /api/admin/galleries/{id} | галерея только владельцу (иначе 404) / изменение / каскадное удаление фото из MinIO |
| PUT | /api/admin/galleries/{id}/cover | обложка (`coverPhotoId: null` = сброс, fallback на последнее фото) |
| PUT | /api/admin/galleries/order | порядок карточек (drag-and-drop), `sort_order` = индекс в `ids` |
| POST | /api/admin/photos/presign | presigned PUT URL (15 мин) |
| POST | /api/admin/photos/commit | stat → проверка ≤ UPLOAD_MAX_SIZE_MB → thumb (JPEG 300px q0.85) → БД |
| DELETE | /api/admin/photos/{id} | удаление фото + объектов MinIO |

## Ключевые проектные решения

- **Два фида**: главная — карточки галерей (`/galleries/cards`, порядок задаёт админ);
  `/galleries/public` — фото-лента, оставлена на будущее/внешнее использование.
- **Курсоры opaque**: карточки `"<sortOrder>:<uuid>"`, фото `"<ms>:<uuid>"`;
  `nextCursor: null` = конец ленты. Offset-пагинация запрещена.
- **Обложка**: `cover_photo_id` (FK ON DELETE SET NULL), fallback — последнее фото;
  резолв батчами (`findByIds` + `findByGalleryIds`), без N+1.
- **PIN-кука**: `GalleryAccessSession(ids)`, HMAC тем же секретом, maxAge 7 дней;
  в API отдаётся только `hasPinCode`; пустое поле в форме = не менять.
- **Thumbs**: всегда JPEG (`thumbs/{uuid}.jpg`, 300px, q0.85); загрузка jpg/png/gif.
- **commit синхронный** (Dispatchers.IO) — без фонового поллинга; лимит размера
  проверяется по stat при commit (presigned URL на чтение не даём).
- **Admin-сид**: env `ADMIN_EMAIL`/`ADMIN_PASSWORD` (дефолт `admin@mypins.local`/`admin123`).
- **Auth-гард**: `AuthService.ready()` + functional guard на `/admin/*`, returnUrl
  с защитой от open-redirect.
- **pathRewrite в server.ts** (`'^/': '/api/'`) — рабочий, не «чинить».
- DTO не генерируются: `openapi.yaml` + руками `model/*.kt` + `entities/*.model.ts`
  одним коммитом при изменении контракта.

## Implementation Stages

### ✅ Stage 0–4: Backend (docs/infra, схема БД, модели/сервисы/хранилище, auth/seed, routes)
### ✅ Stage 5–7: Frontend (entities/services, публичные страницы, админка + i18n)
### ✅ Phase A: баги интеграции (2026-12-05) — gallerySlug в PhotoResponse, returnUrl, cleanup
### ✅ Stage 8: карточная лента (M4, 2026-12) — `sort_order`, `cover_photo_id`,
реorder drag-and-drop, выбор обложки, страница фото `/gallery/:slug/photo/:photoId`,
backfill sort_order, `GET /api/admin/galleries/{id}`
### ✅ Stage 9: тесты (2026-12-08, верифицировано)
- Backend `./gradlew test` — **17/17 зелёные**: `CardsCursorTest` (4: encode/decode),
  `ApiRoutesTest` (13: идемпотентная миграция + backfill, cards только публичные в
  sort_order, пагинация с tie-break по id, fallback обложки, reorder, ownership,
  404/400 на битый ввод, auth login/me/interceptor, PIN-флоу).
- Frontend `npm test` — **61/61 в 8 spec-файлах** (home, gallery, photo-page,
  admin-страницы, login, app), `npm run build` — успешно.
- i18n: 52/52 ключей RU/EN.

---

## Remaining Work (актуальный план, 2026-12-08)

### 📦 Phase 0: первый коммит
Репозиторий без единого коммита; индекс готов (ренейм-изменения застейджены).
Сделать initial commit текущего состояния.

### 🟠 Phase B: E2E-прогон основного флоу (ручная проверка, человек)
⚠️ После ренейма старые данные не мигрируются: compose-проект теперь `mypins`,
новая БД `mypins` и новый бакет `mypins-images` в новых volumes. Старый volume
`self-gallery-app_pgdata` (и minio-данные) удалить при следующем запуске docker:
`docker volume rm self-gallery-app_pgdata`.

1. `make infra && make backend && make frontend`
2. Логин env-админом (`admin@mypins.local`/`admin123`) → создать **публичную**
   галерею → загрузить 5+ фото → главная: карточки, infinite scroll; reorder
   drag-and-drop сохраняет порядок; обложка ставится/сбрасывается.
3. Создать **приватную** галерею с PIN → инкогнито `/gallery/{slug}` → PIN-форма →
   доступ по куке → фото видны; noindex в head.
4. Страница фото `/gallery/:slug/photo/:id` (из ленты и из галереи).
5. Клик «Galleries» без сессии → /login?returnUrl=… → после входа админ-список.
6. Thumbs в MinIO (`mypins-images/thumbs/{uuid}.jpg`); удаление фото/галереи
   каскадно чистит MinIO.
7. SSR: view-source главной содержит `<img>`, title mypins.

### 🟡 Phase C: добивка тестов (опционально, покрытие уже приличное)
- [ ] Backend: юнит-тесты GalleryService (slug, PIN normalize/verify) и
      PhotoService пачкой к роутовым — сейчас всё покрыто через `ApiRoutesTest`.
- [ ] Backend: media-routes (паттерн ключа, 404) и commit happy-path с моком MinIO.
- [ ] Frontend: specs на GalleryService/PhotoService (HttpClient-модели).
- [ ] `make prod` (nginx-профиль) — smoke по прод-сборке.

### 🟢 Phase D: Полировка (по желанию)
- Пустая главная: empty-state «No galleries published yet» — ок, можно добавить
  ссылку на логин для фотографа.
- presign: ранняя проверка размера (сейчас лимит срабатывает на commit — 400/413).
- Ревью security: SameSite/Secure куки в проде, CORS через nginx.

## Verification

1. `./gradlew test` и `npm test` — зелёные (на 2026-12-08: 17/17 и 61/61).
2. `make infra` → `make backend` → `make frontend`.
3. Публичная галерея + фото → карточки на главной, reorder, обложка.
4. Приватная галерея + PIN в инкогнито; noindex; страница фото.
5. SSR: view-source главной содержит `<img>`.
6. `make prod` — smoke (когда будет готов).