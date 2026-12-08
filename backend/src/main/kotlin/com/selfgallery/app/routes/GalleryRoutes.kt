package com.selfgallery.app.routes

import com.selfgallery.app.model.GalleryAccessRequest
import com.selfgallery.app.service.GalleryService
import com.selfgallery.app.service.PhotoService
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import io.ktor.server.sessions.*
import org.koin.ktor.ext.inject

fun Routing.configureGalleryRoutes() {
    val galleryService by inject<GalleryService>()
    val photoService by inject<PhotoService>()

    // Публичная лента (курсорная пагинация)
    get("/api/galleries/public") {
        val cursor = call.request.queryParameters["cursor"]
        call.respond(photoService.publicFeed(cursor))
    }

    // Публичные карточки галерей для главной (константный сегмент приоритетнее {slug})
    get("/api/galleries/cards") {
        val cursor = call.request.queryParameters["cursor"]
        call.respond(galleryService.publicCards(cursor))
    }

    // Метаданные галереи + признак доступа
    get("/api/galleries/{slug}") {
        val slug = call.parameters["slug"] ?: return@get
        val gallery = galleryService.findBySlug(slug) ?: return@get call.respond(HttpStatusCode.NotFound)
        call.respond(gallery.toResponse(hasAccess = call.hasGalleryAccess(gallery.id.toString())))
    }

    // Проверка PIN и выдача доступа
    post("/api/galleries/{slug}/access") {
        val slug = call.parameters["slug"] ?: return@post
        val gallery = galleryService.findBySlug(slug) ?: return@post call.respond(HttpStatusCode.NotFound)

        if (!gallery.isPrivate) return@post call.respond(mapOf("granted" to true))

        val body = call.receive<GalleryAccessRequest>()
        if (!galleryService.verifyPin(gallery, body.pinCode)) {
            call.respond(HttpStatusCode.Unauthorized, mapOf("error" to "Invalid PIN code"))
            return@post
        }

        call.grantGalleryAccess(gallery.id.toString())
        call.respond(mapOf("granted" to true))
    }

    // Фото галереи (403, если приватная и нет доступа)
    get("/api/galleries/{slug}/photos") {
        val slug = call.parameters["slug"] ?: return@get
        val gallery = galleryService.findBySlug(slug) ?: return@get call.respond(HttpStatusCode.NotFound)

        if (gallery.isPrivate && !call.hasGalleryAccess(gallery.id.toString())) {
            call.respond(HttpStatusCode.Forbidden, mapOf("error" to "Access denied"))
            return@get
        }

        call.respond(photoService.findByGalleryId(gallery.id))
    }
}
