package com.selfgallery.app.routes

import com.selfgallery.app.infrastructure.ImageProcessor
import com.selfgallery.app.infrastructure.MinioStorage
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.response.*
import io.ktor.server.routing.*

/** Раздача фото из MinIO: /api/media/photos/{uuid}.jpg и /api/media/thumbs/{uuid}.jpg. */
fun Routing.configureMediaRoutes() {
    get("/api/media/{key...}") {
        val key = call.parameters.getAll("key")?.joinToString("/") ?: ""

        if (!ImageProcessor.MEDIA_KEY_PATTERN.matches(key)) {
            call.respond(HttpStatusCode.NotFound)
            return@get
        }

        val bytes = try {
            MinioStorage.download(key).use { it.readBytes() }
        } catch (e: Exception) {
            null
        }
        if (bytes == null) {
            call.respond(HttpStatusCode.NotFound)
            return@get
        }

        val contentType = when {
            key.endsWith(".png") -> ContentType.Image.PNG
            key.endsWith(".gif") -> ContentType.Image.GIF
            else -> ContentType.Image.JPEG
        }
        call.response.header(HttpHeaders.CacheControl, "public, max-age=31536000, immutable")
        call.respondBytes(bytes, contentType)
    }
}
