# DB и storage

PostgreSQL / Exposed / MinIO — правила для Backend Worker при работе с данными.
Контракты — в `architecture-and-contracts.md`, стиль слоёв — в `back-code-style.md`.

## Стек

PostgreSQL 17; Exposed 0.60.0 (`exposed-core`, `exposed-dao`, `exposed-jdbc`, `exposed-java-time`);
HikariCP 6.3.0 (`DatabaseFactory`); MinIO 8.5.17; Thumbnailator 0.4.20.

## Таблицы и миграции

- Таблицы — `object X : Table("x")` в `repository/`; PK `uuid`, FK с
  `references(..., onDelete = ReferenceOption.CASCADE)`.
- Индексы — в `init { index(...) }` table-object; для keyset-пагинации составной `(created_at, id)`.
- Миграция идемпотентна при старте (`SchemaMigrator.migrate()`): `SchemaUtils.create(...)`;
  деструктивные шаги (`DROP TABLE`) — только явными утверждениями в миграторе.
- `SchemaUtils.create` не добавляет колонки в существующую таблицу: новая колонка =
  либо явный `ALTER` в миграторе, либо пересоздание (dev-режим).

## Транзакции и корутины — строго

Event loop Netty не блокируем:

- Целевой стиль: `suspend`-функция сервиса → `newSuspendedTransaction(Dispatchers.IO) { ... }`.
- Текущий код использует блокирующий `transaction {}` — допустим только внутри
  `withContext(Dispatchers.IO)` (образец: `PhotoService.createFromUploadedKey`);
  при правке файла мигрировать на suspended-транзакции.
- `transaction {}` напрямую из роута или корутины без IO-диспетчера — запрещено.
- Один `transaction` — одна единица согласованности; I/O в MinIO — вне SQL-транзакции.

```kotlin
suspend fun create(galleryId: UUID, key: String): Photo = newSuspendedTransaction(Dispatchers.IO) {
    val id = Photos.insert { it[Photos.galleryId] = galleryId; it[Photos.originalKey] = key }[Photos.id]
    Photos.select { Photos.id eq id }.single().toPhoto()
}
```

## Даты

- Только `java.time`: `LocalDateTime`, `Instant`, `ZoneOffset.UTC`; колонка `datetime(...)`
  из `exposed-java-time`, дефолт `CurrentDateTime`. `java.util.Date` и «миллис в БД» запрещены.
- Курсор ленты — opaque-строка `"<epochMillis>:<uuid>"`, encode/decode в repository (`FeedCursor`).

## Запросы

- Keyset-пагинация (публичная лента):

```kotlin
val q = Photos.innerJoin(Galleries).select(Photos.columns)
    .where(Galleries.isPrivate eq false)
    .orderBy(Photos.createdAt, SortOrder.DESC).orderBy(Photos.id, SortOrder.DESC)
if (cursor != null) q.andWhere {
    (Photos.createdAt less cursor.createdAt) or
    ((Photos.createdAt eq cursor.createdAt) and (Photos.id less cursor.id))
}
```

- `limit + 1` для `hasNext`, `take(limit)` для страницы. N+1 запрещён: батч-загрузка
  `inList` (`PhotoRepository.findByGalleryIds`).

## MinIO и изображения

- Бакет — `AppConfig.minioBucket`; префиксы `photos/` (оригиналы) и `thumbs/` (превью);
  ключи — UUID (`photos/{uuid}.{jpg|png|gif}`, `thumbs/{uuid}.jpg`).
- Допустимые типы: jpeg/png/gif (WebP не поддерживает Thumbnailator); размер ≤ `uploadMaxSizeBytes`.
- Превью — только в памяти: `MinioStorage.download(key)` → байты → `ImageProcessor.thumbnail`
  (JPEG, 300px по ширине, q0.85) → `MinioStorage.upload(thumbs/{uuid}.jpg`). Временные файлы
  на диске запрещены.
- Весь I/O MinIO/Thumbnailator — внутри `Dispatchers.IO` (блокирующий SDK).
- Presigned PUT живёт 15 минут; commit валидирует существование объекта через `stat`.
- Очистка при откате/удалении: после неудачного INSERT или удаления галереи — удалить
  `originalKey` и `thumbKey` best-effort (`PhotoService.deleteObjects`), лог warn, запрос не падает.
- Чтение — только через `/api/media/{key}` с валидацией ключа (`MEDIA_KEY_PATTERN`),
  immutable-кэш 1 год.