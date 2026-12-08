# Backend code-style

Kotlin 2.4.0 / Ktor 3.1.2 — правила для Worker/Reviewer. Слои и контракты — в `architecture-and-contracts.md`.

## Стек

- Kotlin 2.4.0, JVM target 26 (`build.gradle.kts`: `jvmTarget = JvmTarget.JVM_26`).
- Ktor 3.1.2 (Netty): `server-core`, `content-negotiation` (kotlinx-json), `status-pages`, `sessions`, `auth`.
- Koin 4.1.0 (`koin-ktor`, `koin-logger-slf4j`).
- Exposed 0.60.0 + HikariCP 6.3.0 + PostgreSQL driver; bcrypt `at.favre.lib:bcrypt` 0.10.2.
- MinIO 8.5.17, Thumbnailator 0.4.20; Logback 1.5.18 (SLF4J).

## Koin 4.1.x + Ktor 3 — строго

В Ktor 3 `Routing` стал интерфейсом; `koin-ktor` 4.0.x падает с
`IncompatibleClassChangeError: Found interface Routing`. Правила:

- Koin только 4.1.0 (`koinVersion` в `build.gradle.kts`); даунгрейд запрещён.
- Модули — только в `di/Modules.kt`: `val appModule = module { single { GalleryService() } }`.
- Установка — `install(Koin) { modules(appModule) }` в `Application.kt`.
- Инъекция в роутах — `val service by inject<GalleryService>()` (`org.koin.ktor.ext.inject`).
- API из 4.0.x (старый синтаксис модулей, DI внутри `routing { }`) не использовать.

## Слои

`Routing` (тонкий контроллер) → `Service` (логика) → `Repository` (Exposed).

- **Routes**: разбор/валидация входа (UUID, regex), маппинг DTO, коды статусов.
  Без бизнес-логики, без `try-catch`, без SQL.
- **Services**: бизнес-логика, корутины (`suspend` + `Dispatchers.IO`), bcrypt через
  `PasswordHasher`, доменные исключения; синглтоны через Koin.
- **Repositories**: `object` c Exposed-таблицами; весь SQL здесь; транзакции — по `db-and-storage.md`.

## Роуты — каркас

```kotlin
post("/api/admin/photos/commit") {
    val body = call.receive<CommitRequest>()
    val galleryId = parseUuid(body.galleryId)
        ?: return@post call.respond(HttpStatusCode.BadRequest, err("Invalid galleryId"))
    call.respond(photoService.createFromUploadedKey(galleryId, body.key))
}
```

Приём: receive → валидация → вызов сервиса → respond. Ошибки входа — ранний `return@post`.

## Ошибки — только через StatusPages

Голые `try-catch` в роутах запрещены. Сервисы бросают типизированные доменные
исключения (`PhotoValidationException`, …), `StatusPages` мапит их в коды и `{"error": msg}`:

```kotlin
install(StatusPages) {
    exception<PhotoValidationException> { call, e ->
        call.respond(HttpStatusCode.BadRequest, err(e.message ?: ""))
    }
    exception<Throwable> { call, cause ->
        call.application.log.error(cause)
        call.respond(HttpStatusCode.InternalServerError, err("Internal error"))
    }
}
```

401/403 — интерсептор в `AdminRoutes` (`call.currentUser() == null` → `finish()`).

## Логирование

SLF4J: `private val log = LoggerFactory.getLogger(Foo::class.java)` на класс/object.
Ошибки — `log.error(msg, cause)`. `println` и `printStackTrace` запрещены.

## Безопасность

- Пароли и PIN — только bcrypt (`PasswordHasher.hash/verify`); в DTO наружу PIN не отдаётся
  (только `hasPinCode`).
- Сессии: `UserSession`, `GalleryAccessSession` — Ktor Sessions, HMAC (`SESSION_SECRET`),
  HttpOnly, SameSite=Lax.
- Все константы окружения — через `AppConfig` (env + дефолты); магических строк в коде нет.

## Тесты

Сейчас отсутствуют (`./gradlew test` пуст). Новую логику покрывать тестами в
`src/test/kotlin`: роуты — через Ktor `testApplication`, сервисы — юнит-тестами.