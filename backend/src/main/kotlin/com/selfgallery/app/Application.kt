package com.selfgallery.app

import com.selfgallery.app.config.AppConfig
import com.selfgallery.app.di.appModule
import com.selfgallery.app.infrastructure.AdminSeeder
import com.selfgallery.app.infrastructure.DatabaseFactory
import com.selfgallery.app.infrastructure.MinioStorage
import com.selfgallery.app.infrastructure.SchemaMigrator
import com.selfgallery.app.model.GalleryAccessSession
import com.selfgallery.app.model.UserSession
import com.selfgallery.app.routes.GALLERY_ACCESS_COOKIE_NAME
import com.selfgallery.app.routes.GALLERY_ACCESS_MAX_AGE
import com.selfgallery.app.routes.configureAdminRoutes
import com.selfgallery.app.routes.configureAuthRoutes
import com.selfgallery.app.routes.configureGalleryRoutes
import com.selfgallery.app.routes.configureHealthRoutes
import com.selfgallery.app.routes.configureMediaRoutes
import com.selfgallery.app.service.GalleryValidationException
import io.ktor.http.*
import io.ktor.serialization.kotlinx.json.*
import io.ktor.server.application.*
import io.ktor.server.engine.*
import io.ktor.server.netty.*
import io.ktor.server.plugins.*
import io.ktor.server.plugins.contentnegotiation.*
import io.ktor.server.plugins.statuspages.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import io.ktor.server.sessions.*
import org.koin.ktor.plugin.Koin

fun main() {
    embeddedServer(Netty, port = AppConfig.port) {
        install(ContentNegotiation) { json() }

        configureStatusPages()

        install(Koin) {
            modules(appModule)
        }

        install(Sessions) {
            cookie<UserSession>(AppConfig.sessionCookieName) {
                transform(SessionTransportTransformerMessageAuthentication(AppConfig.sessionSecret.toByteArray(), "HmacSHA256"))
                cookie.httpOnly = true
                cookie.sameSite = SameSite.Lax
                cookie.path = "/"
            }
            // Доступ к приватным галереям: список id, полученных по PIN
            cookie<GalleryAccessSession>(GALLERY_ACCESS_COOKIE_NAME) {
                transform(SessionTransportTransformerMessageAuthentication(AppConfig.sessionSecret.toByteArray(), "HmacSHA256"))
                cookie.httpOnly = true
                cookie.sameSite = SameSite.Lax
                cookie.path = "/"
                cookie.maxAgeInSeconds = GALLERY_ACCESS_MAX_AGE
            }
        }

        DatabaseFactory.init()
        SchemaMigrator.migrate()
        AdminSeeder.seedIfMissing()
        MinioStorage.init()

        routing {
            configureHealthRoutes()
            configureAuthRoutes()
            configureGalleryRoutes()
            configureAdminRoutes()
            configureMediaRoutes()
        }
    }.start(wait = true)
}

/**
 * Единый формат ошибок {"error": ...} с типизированными статусами
 * (wiki/back-code-style.md). Вынесено отдельно для переиспользования в тестах.
 * JsonConvertException наследует ContentTransformationException — покрыт им же.
 */
fun Application.configureStatusPages() {
    install(StatusPages) {
        exception<GalleryValidationException> { call, e ->
            call.respond(HttpStatusCode.BadRequest, mapOf("error" to (e.message ?: "Validation failed")))
        }
        exception<NoSuchElementException> { call, e ->
            call.respond(HttpStatusCode.NotFound, mapOf("error" to (e.message ?: "Not found")))
        }
        exception<IllegalArgumentException> { call, e ->
            call.respond(HttpStatusCode.BadRequest, mapOf("error" to (e.message ?: "Invalid request")))
        }
        exception<ContentTransformationException> { call, _ ->
            call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Invalid request body"))
        }
        exception<BadRequestException> { call, e ->
            call.respond(HttpStatusCode.BadRequest, mapOf("error" to (e.message ?: "Invalid request")))
        }
        exception<Throwable> { call, cause ->
            call.application.log.error("Unhandled exception", cause)
            call.respond(HttpStatusCode.InternalServerError, mapOf("error" to "Internal error"))
        }
    }
}
