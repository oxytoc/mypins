package com.selfgallery.app.service

import com.selfgallery.app.config.AppConfig
import com.selfgallery.app.infrastructure.ImageProcessor
import com.selfgallery.app.infrastructure.MinioStorage
import com.selfgallery.app.model.Gallery
import com.selfgallery.app.model.Photo
import com.selfgallery.app.model.PhotoFeedResponse
import com.selfgallery.app.model.PhotoResponse
import com.selfgallery.app.repository.FeedCursor
import com.selfgallery.app.repository.PhotoRepository
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.slf4j.LoggerFactory
import java.util.UUID

class PhotoValidationException(message: String) : Exception(message)

class PhotoService {
    private val log = LoggerFactory.getLogger(PhotoService::class.java)

    /** Публичная лента: keyset-пагинация по (created_at, id). nextCursor=null — конец. */
    fun publicFeed(cursorRaw: String?, limit: Int = DEFAULT_LIMIT): PhotoFeedResponse {
        val cursor = cursorRaw?.takeIf { it.isNotBlank() }?.let { FeedCursor.decode(it) }
        val photos = PhotoRepository.publicFeed(cursor, limit + 1)
        val hasNext = photos.size > limit
        val page = photos.take(limit)

        val nextCursor = if (hasNext && page.isNotEmpty()) {
            FeedCursor(createdAt = page.last().createdAt, id = page.last().id).encode()
        } else {
            null
        }

        return PhotoFeedResponse(
            items = page.map { it.toResponse() },
            nextCursor = nextCursor,
        )
    }

    fun findByGalleryId(galleryId: UUID): List<PhotoResponse> =
        PhotoRepository.findByGalleryId(galleryId).map { it.toResponse() }

    /** Фото по id (валидация обложки в админских ручках). */
    suspend fun findById(photoId: UUID): Photo? = withContext(Dispatchers.IO) {
        PhotoRepository.findById(photoId)
    }

    /**
     * Финализация загрузки: оригинал уже в MinIO (presigned PUT).
     * stat → скачать → thumb (JPEG 300px) → залить thumb → записать в БД.
     * Синхронно, в пределах запроса.
     */
    suspend fun createFromUploadedKey(galleryId: UUID, key: String): Photo {
        val normalized = key.trim()
        require(ORIGINAL_KEY_PATTERN.matches(normalized)) { "Invalid storage key" }

        return withContext(Dispatchers.IO) {
            val size = MinioStorage.stat(normalized)
                ?: throw PhotoValidationException("Uploaded object not found in storage")
            require(size <= AppConfig.uploadMaxSizeBytes) { "File too large" }

            val originalBytes = MinioStorage.download(normalized).use { it.readBytes() }
            val metadata = ImageProcessor.inspect(originalBytes)
                ?: throw PhotoValidationException("Unsupported image format")
            val thumbBytes = ImageProcessor.thumbnail(originalBytes)

            val thumbKey = "thumbs/${UUID.randomUUID()}.jpg"
            MinioStorage.upload(thumbKey, thumbBytes, "image/jpeg")

            PhotoRepository.create(
                galleryId = galleryId,
                originalKey = normalized,
                thumbKey = thumbKey,
                width = metadata.width,
                height = metadata.height,
            ) ?: throw IllegalStateException("Failed to create photo")
        }
    }

    /** Удаление фото + объектов MinIO (best-effort после удаления из БД). */
    fun delete(photoId: UUID): Boolean {
        val photo = PhotoRepository.findById(photoId) ?: return false
        PhotoRepository.delete(photoId)
        deleteObjects(photo)
        return true
    }

    /** Удаление всех фото галереи (при удалении галереи). */
    fun deleteAllByGallery(galleryId: UUID) {
        PhotoRepository.deleteByGalleryId(galleryId).forEach { deleteObjects(it) }
    }

    private fun deleteObjects(photo: com.selfgallery.app.model.Photo) {
        try {
            MinioStorage.delete(photo.originalKey)
            MinioStorage.delete(photo.thumbKey)
        } catch (e: Exception) {
            log.warn("Failed to delete MinIO objects for photo ${photo.id}: ${e.message}")
        }
    }

    companion object {
        const val DEFAULT_LIMIT = 24
        val ORIGINAL_KEY_PATTERN = Regex("^photos/[0-9a-fA-F-]{36}\\.(jpg|jpeg|png|gif)$")
    }
}
