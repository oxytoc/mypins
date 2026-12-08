package com.selfgallery.app.routes

import com.selfgallery.app.config.AppConfig
import com.selfgallery.app.configureStatusPages
import com.selfgallery.app.di.appModule
import com.selfgallery.app.infrastructure.PasswordHasher
import com.selfgallery.app.infrastructure.SchemaMigrator
import com.selfgallery.app.model.CoverRequest
import com.selfgallery.app.model.Gallery
import com.selfgallery.app.model.GalleryAccessRequest
import com.selfgallery.app.model.GalleryAccessSession
import com.selfgallery.app.model.GalleryCardsResponse
import com.selfgallery.app.model.GalleryResponse
import com.selfgallery.app.model.LoginRequest
import com.selfgallery.app.model.Photo
import com.selfgallery.app.model.ReorderRequest
import com.selfgallery.app.model.UpdateGalleryRequest
import com.selfgallery.app.model.User
import com.selfgallery.app.model.UserSession
import com.selfgallery.app.repository.CardsCursor
import com.selfgallery.app.repository.Galleries
import com.selfgallery.app.repository.GalleryRepository
import com.selfgallery.app.repository.PhotoRepository
import com.selfgallery.app.repository.Photos
import com.selfgallery.app.repository.UserRepository
import io.ktor.client.HttpClient
import io.ktor.client.plugins.contentnegotiation.ContentNegotiation as ClientContentNegotiation
import io.ktor.client.plugins.cookies.HttpCookies
import io.ktor.client.request.delete
import io.ktor.client.request.get
import io.ktor.client.request.post
import io.ktor.client.request.put
import io.ktor.client.request.setBody
import io.ktor.client.call.body
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.http.contentType
import io.ktor.serialization.kotlinx.json.json
import io.ktor.server.application.*
import io.ktor.server.plugins.contentnegotiation.ContentNegotiation as ServerContentNegotiation
import io.ktor.server.routing.routing
import io.ktor.server.sessions.SessionTransportTransformerMessageAuthentication
import io.ktor.server.sessions.Sessions
import io.ktor.server.sessions.cookie
import io.ktor.server.testing.ApplicationTestBuilder
import io.ktor.server.testing.testApplication
import kotlinx.coroutines.runBlocking
import org.jetbrains.exposed.sql.Database
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.transactions.transaction
import org.jetbrains.exposed.sql.update
import org.junit.jupiter.api.BeforeEach
import org.koin.ktor.plugin.Koin
import java.time.LocalDateTime
import java.util.UUID
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * API-сьют на H2 (PostgreSQL-mode): миграция, карточки, порядок, обложка,
 * регрессии M2 (статусы ошибок) и M3 (удаление чужой галереи).
 * MinIO не нужен: тестируемые ручки не трогают объекты (удаление — best-effort).
 */
class ApiRoutesTest {
    private lateinit var owner: User
    private lateinit var stranger: User

    @BeforeEach
    fun setupDatabase() {
        // Свежая in-memory БД на каждый тест; DB_CLOSE_DELAY=-1 держит её до конца JVM
        Database.connect(
            "jdbc:h2:mem:${UUID.randomUUID()};MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
            driver = "org.h2.Driver",
        )
        SchemaMigrator.migrate()
        owner = UserRepository.create("owner@test.local", "pass1234")
        stranger = UserRepository.create("stranger@test.local", "pass1234")
    }

    // --- Инфраструктура тестового приложения ---

    private fun ApplicationTestBuilder.apiApplication() {
        application {
            installApiPlugins()
            routing {
                configureAuthRoutes()
                configureGalleryRoutes()
                configureAdminRoutes()
            }
        }
    }

    private fun Application.installApiPlugins() {
        install(ServerContentNegotiation) { json() }
        configureStatusPages()
        install(Koin) { modules(appModule) }
        install(Sessions) {
            cookie<UserSession>(AppConfig.sessionCookieName) {
                transform(SessionTransportTransformerMessageAuthentication(AppConfig.sessionSecret.toByteArray(), "HmacSHA256"))
                cookie.path = "/"
            }
            cookie<GalleryAccessSession>(GALLERY_ACCESS_COOKIE_NAME) {
                transform(SessionTransportTransformerMessageAuthentication(AppConfig.sessionSecret.toByteArray(), "HmacSHA256"))
                cookie.path = "/"
            }
        }
    }

    private fun ApplicationTestBuilder.jsonClient(): HttpClient = createClient {
        install(HttpCookies)
        install(ClientContentNegotiation) { json() }
    }

    private suspend fun ApplicationTestBuilder.login(email: String, password: String): HttpClient {
        val client = jsonClient()
        val response = client.post("/api/auth/login") {
            contentType(ContentType.Application.Json)
            setBody(LoginRequest(email, password))
        }
        assertEquals(HttpStatusCode.OK, response.status)
        return client
    }

    private fun gallery(title: String, owner: User = this.owner, isPrivate: Boolean = false, pinHash: String? = null): Gallery =
        runBlocking {
            GalleryRepository.create(owner.id, title, null, title, isPrivate, pinHash)!!
        }

    private fun photo(galleryId: UUID): Photo =
        PhotoRepository.create(
            galleryId,
            "photos/${UUID.randomUUID()}.jpg",
            "thumbs/${UUID.randomUUID()}.jpg",
            300,
            200,
        )!!

    private fun setPhotoCreatedAt(photoId: UUID, value: LocalDateTime) {
        transaction {
            Photos.update({ Photos.id eq photoId }) { it[Photos.createdAt] = value }
        }
    }

    // --- Миграция (M1, n4) ---

    @Test
    fun `migration is idempotent and backfills sort_order by created_at desc`() {
        SchemaMigrator.migrate() // второй прогон на пустой схеме — без ошибок

        val g1 = gallery("alpha")
        val g2 = gallery("beta")
        val g3 = gallery("gamma")
        // Легаси-состояние: все sort_order=0, разные created_at
        transaction {
            Galleries.update({ Galleries.id eq g1.id }) {
                it[Galleries.sortOrder] = 0
                it[Galleries.createdAt] = LocalDateTime.of(2026, 1, 1, 0, 0)
            }
            Galleries.update({ Galleries.id eq g2.id }) {
                it[Galleries.sortOrder] = 0
                it[Galleries.createdAt] = LocalDateTime.of(2026, 1, 2, 0, 0)
            }
            Galleries.update({ Galleries.id eq g3.id }) {
                it[Galleries.sortOrder] = 0
                it[Galleries.createdAt] = LocalDateTime.of(2026, 1, 3, 0, 0)
            }
        }

        SchemaMigrator.migrate() // backfill

        val ordered = runBlocking { GalleryRepository.findByOwnerId(owner.id) }
        assertEquals(listOf(g3.id, g2.id, g1.id), ordered.map { it.id })
        assertEquals(listOf(0, 1, 2), ordered.map { it.sortOrder })

        // Guard: после reorder max>0 — повторная миграция порядок не трогает
        runBlocking { GalleryRepository.reorder(owner.id, listOf(g1.id, g2.id, g3.id)) }
        SchemaMigrator.migrate()
        assertEquals(
            listOf(g1.id, g2.id, g3.id),
            runBlocking { GalleryRepository.findByOwnerId(owner.id) }.map { it.id },
        )
    }

    @Test
    fun `backfill keeps a single gallery at zero`() {
        val solo = gallery("solo")
        transaction {
            Galleries.update({ Galleries.id eq solo.id }) { it[Galleries.sortOrder] = 0 }
        }
        SchemaMigrator.migrate()
        assertEquals(0, runBlocking { GalleryRepository.findById(solo.id) }!!.sortOrder)
    }

    // --- Публичные карточки ---

    @Test
    fun `cards show only public galleries in sort_order`() = testApplication {
        apiApplication()
        val publicA = gallery("public-a")
        val publicB = gallery("public-b")
        gallery("private-c", isPrivate = true, pinHash = PasswordHasher.hash("1234"))
        runBlocking { GalleryRepository.reorder(owner.id, listOf(publicB.id, publicA.id)) }

        val response = jsonClient().get("/api/galleries/cards")
        assertEquals(HttpStatusCode.OK, response.status)
        val body = response.body<GalleryCardsResponse>()
        assertEquals(listOf("public-b", "public-a"), body.items.map { it.slug })
        assertNull(body.nextCursor)
    }

    @Test
    fun `cards paginate with equal sort_order using id tie-break`() = testApplication {
        apiApplication()
        val created = (1..25).map { gallery("g$it") }
        // Все галереи в одном sort_order=0 — keyset должен работать по id
        transaction { Galleries.update { it[Galleries.sortOrder] = 0 } }

        val client = jsonClient()
        val page1 = client.get("/api/galleries/cards").body<GalleryCardsResponse>()
        assertEquals(24, page1.items.size)
        assertNotNull(page1.nextCursor)

        val cursor = CardsCursor.decode(page1.nextCursor!!)
        assertNotNull(cursor)
        assertEquals(0, cursor.sortOrder)
        assertEquals(page1.items.last().id, cursor.id.toString())

        val page2 = client.get("/api/galleries/cards?cursor=${page1.nextCursor}").body<GalleryCardsResponse>()
        assertEquals(1, page2.items.size)
        assertNull(page2.nextCursor)

        // Без дублей и потерь: ровно все 25 галерей
        val allIds = (page1.items + page2.items).map { it.id }
        assertEquals(25, allIds.toSet().size)
        assertEquals(created.map { it.id.toString() }.toSet(), allIds.toSet())
    }

    @Test
    fun `cover falls back to latest photo and empty gallery has null cover`() = testApplication {
        apiApplication()
        val withPhotos = gallery("with-photos")
        val empty = gallery("empty")
        val old = photo(withPhotos.id)
        val new = photo(withPhotos.id)
        setPhotoCreatedAt(old.id, LocalDateTime.of(2026, 1, 1, 0, 0))
        setPhotoCreatedAt(new.id, LocalDateTime.of(2026, 2, 1, 0, 0))

        val body = jsonClient().get("/api/galleries/cards").body<GalleryCardsResponse>()
        val card = body.items.single { it.id == withPhotos.id.toString() }
        assertEquals("/api/media/${new.thumbKey}", card.cover?.url)
        assertEquals(300, card.cover?.width)
        assertEquals(200, card.cover?.height)

        val emptyCard = body.items.single { it.id == empty.id.toString() }
        assertNull(emptyCard.cover)
    }

    // --- Порядок (PUT /order) ---

    @Test
    fun `order validates ids and reorders cards`() = testApplication {
        apiApplication()
        val g1 = gallery("one")
        val g2 = gallery("two")
        val foreign = gallery("foreign", owner = stranger, isPrivate = true, pinHash = PasswordHasher.hash("1234"))
        val client = login(owner.email, "pass1234")

        val duplicates = client.put("/api/admin/galleries/order") {
            contentType(ContentType.Application.Json)
            setBody(ReorderRequest(listOf(g1.id.toString(), g1.id.toString())))
        }
        assertEquals(HttpStatusCode.BadRequest, duplicates.status)

        val foreignId = client.put("/api/admin/galleries/order") {
            contentType(ContentType.Application.Json)
            setBody(ReorderRequest(listOf(g1.id.toString(), foreign.id.toString())))
        }
        assertEquals(HttpStatusCode.Forbidden, foreignId.status)

        val invalidUuid = client.put("/api/admin/galleries/order") {
            contentType(ContentType.Application.Json)
            setBody(ReorderRequest(listOf("not-a-uuid")))
        }
        assertEquals(HttpStatusCode.BadRequest, invalidUuid.status)

        val ok = client.put("/api/admin/galleries/order") {
            contentType(ContentType.Application.Json)
            setBody(ReorderRequest(listOf(g2.id.toString(), g1.id.toString())))
        }
        assertEquals(HttpStatusCode.NoContent, ok.status)

        val cards = client.get("/api/galleries/cards").body<GalleryCardsResponse>()
        assertEquals(listOf("two", "one"), cards.items.map { it.slug })
    }

    // --- Обложка (PUT /cover) ---

    @Test
    fun `cover validates ownership and resets with null`() = testApplication {
        apiApplication()
        val mine = gallery("mine")
        val p1 = photo(mine.id)
        val p2 = photo(mine.id)
        setPhotoCreatedAt(p1.id, LocalDateTime.of(2026, 1, 1, 0, 0))
        setPhotoCreatedAt(p2.id, LocalDateTime.of(2026, 2, 1, 0, 0))
        val foreignGallery = gallery("foreign", owner = stranger)
        val foreignPhoto = photo(foreignGallery.id)
        val client = login(owner.email, "pass1234")

        val foreign = client.put("/api/admin/galleries/${mine.id}/cover") {
            contentType(ContentType.Application.Json)
            setBody(CoverRequest(coverPhotoId = foreignPhoto.id.toString()))
        }
        assertEquals(HttpStatusCode.BadRequest, foreign.status)

        val missingGallery = client.put("/api/admin/galleries/${UUID.randomUUID()}/cover") {
            contentType(ContentType.Application.Json)
            setBody(CoverRequest(coverPhotoId = p1.id.toString()))
        }
        assertEquals(HttpStatusCode.NotFound, missingGallery.status)

        val missingPhoto = client.put("/api/admin/galleries/${mine.id}/cover") {
            contentType(ContentType.Application.Json)
            setBody(CoverRequest(coverPhotoId = UUID.randomUUID().toString()))
        }
        assertEquals(HttpStatusCode.NotFound, missingPhoto.status)

        // Выбранное (старое) фото становится обложкой вместо последнего
        val ok = client.put("/api/admin/galleries/${mine.id}/cover") {
            contentType(ContentType.Application.Json)
            setBody(CoverRequest(coverPhotoId = p1.id.toString()))
        }
        assertEquals(HttpStatusCode.OK, ok.status)
        assertEquals(p1.id.toString(), ok.body<GalleryResponse>().coverPhotoId)
        var cards = client.get("/api/galleries/cards").body<GalleryCardsResponse>()
        assertEquals("/api/media/${p1.thumbKey}", cards.items.single { it.id == mine.id.toString() }.cover?.url)

        // null сбрасывает → fallback на последнее фото
        val reset = client.put("/api/admin/galleries/${mine.id}/cover") {
            contentType(ContentType.Application.Json)
            setBody(CoverRequest(coverPhotoId = null))
        }
        assertEquals(HttpStatusCode.OK, reset.status)
        assertNull(reset.body<GalleryResponse>().coverPhotoId)
        cards = client.get("/api/galleries/cards").body<GalleryCardsResponse>()
        assertEquals("/api/media/${p2.thumbKey}", cards.items.single { it.id == mine.id.toString() }.cover?.url)
    }

    // --- Удаление (регрессия M3) ---

    @Test
    fun `delete foreign gallery returns 404 and keeps photos`() = testApplication {
        apiApplication()
        val foreign = gallery("foreign", owner = stranger)
        val foreignPhoto = photo(foreign.id)
        val client = login(owner.email, "pass1234")

        val response = client.delete("/api/admin/galleries/${foreign.id}")
        assertEquals(HttpStatusCode.NotFound, response.status)
        assertNotNull(PhotoRepository.findById(foreignPhoto.id))
        assertNotNull(runBlocking { GalleryRepository.findById(foreign.id) })

        val missing = client.delete("/api/admin/galleries/${UUID.randomUUID()}")
        assertEquals(HttpStatusCode.NotFound, missing.status)
    }

    @Test
    fun `delete own gallery removes it with photos`() = testApplication {
        apiApplication()
        val mine = gallery("mine")
        val minePhoto = photo(mine.id)
        val client = login(owner.email, "pass1234")

        val response = client.delete("/api/admin/galleries/${mine.id}")
        assertEquals(HttpStatusCode.NoContent, response.status)
        assertNull(runBlocking { GalleryRepository.findById(mine.id) })
        assertNull(PhotoRepository.findById(minePhoto.id))
    }

    // --- Статусы ошибок (регрессия M2) ---

    @Test
    fun `invalid json returns 400 not 200`() = testApplication {
        apiApplication()
        val client = login(owner.email, "pass1234")

        val response = client.put("/api/admin/galleries/order") {
            contentType(ContentType.Application.Json)
            setBody("{broken json")
        }
        assertEquals(HttpStatusCode.BadRequest, response.status)
        assertTrue(response.bodyAsText().contains("error"))
    }

    @Test
    fun `invalid uuid in path returns 400 not 500`() = testApplication {
        apiApplication()
        val client = login(owner.email, "pass1234")

        val response = client.put("/api/admin/galleries/not-a-uuid") {
            contentType(ContentType.Application.Json)
            setBody(UpdateGalleryRequest(title = "x"))
        }
        assertEquals(HttpStatusCode.BadRequest, response.status)
        assertTrue(response.bodyAsText().contains("error"))
    }

    // --- Auth и PIN-флоу не сломаны ---

    @Test
    fun `auth login, me and admin interceptor still work`() = testApplication {
        apiApplication()
        val client = jsonClient()

        val bad = client.post("/api/auth/login") {
            contentType(ContentType.Application.Json)
            setBody(LoginRequest(owner.email, "wrong-password"))
        }
        assertEquals(HttpStatusCode.Unauthorized, bad.status)

        val ok = client.post("/api/auth/login") {
            contentType(ContentType.Application.Json)
            setBody(LoginRequest(owner.email, "pass1234"))
        }
        assertEquals(HttpStatusCode.OK, ok.status)
        assertEquals(HttpStatusCode.OK, client.get("/api/auth/me").status)

        val anonymous = jsonClient().get("/api/admin/galleries")
        assertEquals(HttpStatusCode.Unauthorized, anonymous.status)
    }

    @Test
    fun `private gallery pin flow still works`() = testApplication {
        apiApplication()
        val private = gallery("secret", isPrivate = true, pinHash = PasswordHasher.hash("1234"))
        val client = jsonClient()

        val denied = client.get("/api/galleries/secret/photos")
        assertEquals(HttpStatusCode.Forbidden, denied.status)

        val wrong = client.post("/api/galleries/secret/access") {
            contentType(ContentType.Application.Json)
            setBody(GalleryAccessRequest(pinCode = "9999"))
        }
        assertEquals(HttpStatusCode.Unauthorized, wrong.status)

        val granted = client.post("/api/galleries/secret/access") {
            contentType(ContentType.Application.Json)
            setBody(GalleryAccessRequest(pinCode = "1234"))
        }
        assertEquals(HttpStatusCode.OK, granted.status)
        assertEquals(HttpStatusCode.OK, client.get("/api/galleries/secret/photos").status)

        // Приватная галерея не попадает в публичные карточки
        val cards = client.get("/api/galleries/cards").body<GalleryCardsResponse>()
        assertTrue(cards.items.none { it.id == private.id.toString() })
    }
}
