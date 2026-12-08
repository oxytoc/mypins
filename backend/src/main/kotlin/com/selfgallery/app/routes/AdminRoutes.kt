package com.selfgallery.app.routes

import com.selfgallery.app.model.CommitRequest
import com.selfgallery.app.model.CoverRequest
import com.selfgallery.app.model.CreateGalleryRequest
import com.selfgallery.app.model.PresignRequest
import com.selfgallery.app.model.PresignResponse
import com.selfgallery.app.model.ReorderRequest
import com.selfgallery.app.model.UpdateGalleryRequest
import com.selfgallery.app.service.GalleryService
import com.selfgallery.app.service.PhotoService
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import org.koin.ktor.ext.inject
import java.util.UUID

private const val PRESIGN_EXPIRY_MINUTES = 15

private val ALLOWED_TYPES = mapOf(
    "image/jpeg" to "jpg",
    "image/png" to "png",
    "image/gif" to "gif",
)

fun Routing.configureAdminRoutes() {
    val galleryService by inject<GalleryService>()
    val photoService by inject<PhotoService>()

    // Все /api/admin/* — только для сессии фотографа
    intercept(ApplicationCallPipeline.Plugins) {
        if (call.request.path().startsWith("/api/admin") && call.currentUser() == null) {
            call.respond(HttpStatusCode.Unauthorized, mapOf("error" to "Unauthorized"))
            finish()
        }
    }

    // --- Галереи ---

    get("/api/admin/galleries") {
        val user = call.currentUser()!!
        call.respond(galleryService.list(user.id).map { it.toResponse(hasAccess = true) })
    }

    get("/api/admin/galleries/{id}") {
        val user = call.currentUser()!!
        val id = call.parameters["id"]?.let { UUID.fromString(it) }
            ?: return@get call.respond(HttpStatusCode.BadRequest)
        val gallery = galleryService.getForOwner(user.id, id)
            ?: return@get call.respond(HttpStatusCode.NotFound, mapOf("error" to "Gallery not found"))
        call.respond(gallery.toResponse(hasAccess = true))
    }

    post("/api/admin/galleries") {
        val user = call.currentUser()!!
        val body = call.receive<CreateGalleryRequest>()
        val gallery = galleryService.create(user.id, body)
        call.respond(HttpStatusCode.Created, gallery.toResponse(hasAccess = true))
    }

    // Порядок карточек на главной. Константный сегмент "order" в Ktor приоритетнее
    // параметрического {id}; регистрируем раньше {id}-ручек дополнительно.
    put("/api/admin/galleries/order") {
        val user = call.currentUser()!!
        val body = call.receive<ReorderRequest>()
        val ids = body.ids.map { raw ->
            runCatching { UUID.fromString(raw) }.getOrNull()
                ?: return@put call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Invalid gallery id"))
        }
        if (ids.size != ids.toSet().size) {
            return@put call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Duplicate gallery ids"))
        }
        val owned = galleryService.list(user.id).map { it.id }.toSet()
        if (!owned.containsAll(ids)) {
            return@put call.respond(HttpStatusCode.Forbidden, mapOf("error" to "You don't have access to one of the galleries"))
        }
        galleryService.reorder(user.id, ids)
        call.respond(HttpStatusCode.NoContent)
    }

    put("/api/admin/galleries/{id}") {
        val user = call.currentUser()!!
        val id = call.parameters["id"]?.let { UUID.fromString(it) }
            ?: return@put call.respond(HttpStatusCode.BadRequest)
        val body = call.receive<UpdateGalleryRequest>()
        val gallery = galleryService.update(user.id, id, body)
        call.respond(gallery.toResponse(hasAccess = true))
    }

    // Обложка галереи: null = сброс (auto-fallback на последнее фото)
    put("/api/admin/galleries/{id}/cover") {
        val user = call.currentUser()!!
        val id = call.parameters["id"]?.let { runCatching { UUID.fromString(it) }.getOrNull() }
            ?: return@put call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Invalid gallery id"))
        val gallery = galleryService.getForOwner(user.id, id)
            ?: return@put call.respond(HttpStatusCode.NotFound, mapOf("error" to "Gallery not found"))

        val body = call.receive<CoverRequest>()
        val coverPhotoId = body.coverPhotoId?.let { raw ->
            val photoId = runCatching { UUID.fromString(raw) }.getOrNull()
                ?: return@put call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Invalid coverPhotoId"))
            val photo = photoService.findById(photoId)
                ?: return@put call.respond(HttpStatusCode.NotFound, mapOf("error" to "Photo not found"))
            if (photo.galleryId != gallery.id) {
                return@put call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Photo does not belong to this gallery"))
            }
            photoId
        }
        call.respond(galleryService.setCover(gallery.id, coverPhotoId).toResponse(hasAccess = true))
    }

    delete("/api/admin/galleries/{id}") {
        val user = call.currentUser()!!
        val id = call.parameters["id"]?.let { UUID.fromString(it) }
            ?: return@delete call.respond(HttpStatusCode.BadRequest)
        // Сначала владение (404 для чужой/несуществующей), только потом удаление
        // фото и объектов MinIO — иначе чужой id уничтожал бы данные (M3).
        val gallery = galleryService.getForOwner(user.id, id)
            ?: return@delete call.respond(HttpStatusCode.NotFound, mapOf("error" to "Gallery not found"))
        photoService.deleteAllByGallery(gallery.id)
        galleryService.delete(user.id, gallery.id)
        call.respond(HttpStatusCode.NoContent)
    }

    // --- Фото: presign → (браузер PUT в MinIO) → commit ---

    post("/api/admin/photos/presign") {
        val body = call.receive<PresignRequest>()
        val ext = ALLOWED_TYPES[body.contentType]
            ?: return@post call.respond(
                HttpStatusCode.UnsupportedMediaType,
                mapOf("error" to "Allowed types: jpg, png, gif"),
            )

        val key = "photos/${UUID.randomUUID()}.$ext"
        val uploadUrl = com.selfgallery.app.infrastructure.MinioStorage.presignedUploadUrl(key, PRESIGN_EXPIRY_MINUTES)
        call.respond(PresignResponse(uploadUrl = uploadUrl, key = key))
    }

    post("/api/admin/photos/commit") {
        val body = call.receive<CommitRequest>()
        val galleryId = try {
            UUID.fromString(body.galleryId)
        } catch (e: IllegalArgumentException) {
            return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to "Invalid galleryId"))
        }
        if (galleryService.findById(galleryId) == null) {
            return@post call.respond(HttpStatusCode.NotFound, mapOf("error" to "Gallery not found"))
        }

        val photo = try {
            photoService.createFromUploadedKey(galleryId, body.key)
        } catch (e: Exception) {
            return@post call.respond(HttpStatusCode.BadRequest, mapOf("error" to (e.message ?: "Commit failed")))
        }
        call.respond(photo.toResponse())
    }

    delete("/api/admin/photos/{id}") {
        val id = call.parameters["id"]?.let { UUID.fromString(it) }
            ?: return@delete call.respond(HttpStatusCode.BadRequest)
        if (photoService.delete(id)) call.respond(HttpStatusCode.NoContent)
        else call.respond(HttpStatusCode.NotFound)
    }
}
