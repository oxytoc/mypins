package com.selfgallery.app.service

import com.selfgallery.app.infrastructure.PasswordHasher
import com.selfgallery.app.model.CreateGalleryRequest
import com.selfgallery.app.model.Gallery
import com.selfgallery.app.model.GalleryCardsResponse
import com.selfgallery.app.model.UpdateGalleryRequest
import com.selfgallery.app.repository.CardsCursor
import com.selfgallery.app.repository.GalleryRepository
import com.selfgallery.app.repository.PhotoRepository
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.UUID
import kotlin.random.Random

class GalleryValidationException(message: String) : Exception(message)

class GalleryService {
    suspend fun list(ownerId: UUID): List<Gallery> = GalleryRepository.findByOwnerId(ownerId)

    suspend fun findById(galleryId: UUID): Gallery? = GalleryRepository.findById(galleryId)

    /** Галерея только если она существует и принадлежит владельцу; иначе null. */
    suspend fun getForOwner(ownerId: UUID, galleryId: UUID): Gallery? {
        val gallery = GalleryRepository.findById(galleryId) ?: return null
        return if (gallery.ownerId == ownerId) gallery else null
    }

    suspend fun findBySlug(slug: String): Gallery? = GalleryRepository.findBySlug(slug)

    /**
     * Публичная лента карточек галерей: keyset по (sort_order, id) ASC.
     * Обложки резолвятся батчами (без N+1): выбранные фото — findByIds,
     * fallback на последнее фото — findLatestByGalleryIds (row_number = 1).
     */
    suspend fun publicCards(cursorRaw: String?, limit: Int = DEFAULT_CARDS_LIMIT): GalleryCardsResponse {
        val cursor = cursorRaw?.takeIf { it.isNotBlank() }?.let { CardsCursor.decode(it) }
        val galleries = GalleryRepository.publicCards(cursor, limit + 1)
        val hasNext = galleries.size > limit
        val page = galleries.take(limit)

        val nextCursor = if (hasNext && page.isNotEmpty()) {
            CardsCursor(sortOrder = page.last().sortOrder, id = page.last().id).encode()
        } else {
            null
        }

        val coversById = PhotoRepository.findByIds(page.mapNotNull { it.coverPhotoId })
        // Обложка не выбрана или фото удалено/не найдено — fallback на последнее фото
        val needFallback = page.filter { g ->
            g.coverPhotoId == null || coversById[g.coverPhotoId]?.galleryId != g.id
        }
        val fallback = PhotoRepository.findLatestByGalleryIds(needFallback.map { it.id })

        val items = page.map { gallery ->
            val chosen = gallery.coverPhotoId?.let { coversById[it] }?.takeIf { it.galleryId == gallery.id }
            gallery.toCard(chosen ?: fallback[gallery.id])
        }
        return GalleryCardsResponse(items = items, nextCursor = nextCursor)
    }

    suspend fun create(ownerId: UUID, request: CreateGalleryRequest): Gallery {
        val title = request.title.trim()
        validateTitle(title)
        val description = normalizeDescription(request.description)
        val isPrivate = request.isPrivate
        val pinHash = normalizePin(request.pinCode, isPrivate, existingHash = null)

        val slug = generateUniqueSlug(title)
        return GalleryRepository.create(
            ownerId = ownerId,
            title = title,
            description = description,
            slug = slug,
            isPrivate = isPrivate,
            pinHash = pinHash,
        ) ?: throw IllegalStateException("Failed to create gallery")
    }

    /**
     * pinCode == null/пустой → PIN не менять; иначе ровно 4 цифры.
     * При isPrivate без PIN (и без существующего) — ошибка.
     */
    suspend fun update(ownerId: UUID, galleryId: UUID, request: UpdateGalleryRequest): Gallery {
        val gallery = GalleryRepository.findById(galleryId) ?: throw NoSuchElementException("Gallery not found")
        if (gallery.ownerId != ownerId) throw GalleryValidationException("You don't have access to this gallery")

        val title = request.title?.trim() ?: gallery.title
        validateTitle(title)
        val description = if (request.description != null) normalizeDescription(request.description) else gallery.description
        val isPrivate = request.isPrivate ?: gallery.isPrivate
        val pinHash = normalizePin(request.pinCode, isPrivate, existingHash = gallery.pinHash)

        return GalleryRepository.update(galleryId, title, description, isPrivate, pinHash)
            ?: throw IllegalStateException("Failed to update gallery")
    }

    suspend fun delete(ownerId: UUID, galleryId: UUID) {
        val gallery = GalleryRepository.findById(galleryId) ?: throw NoSuchElementException("Gallery not found")
        if (gallery.ownerId != ownerId) throw GalleryValidationException("You don't have access to this gallery")
        GalleryRepository.delete(galleryId)
    }

    /**
     * Обложка галереи: null = сброс (auto-fallback на последнее фото).
     * Владение галереей и принадлежность фото проверяются в роуте (образец commit).
     */
    suspend fun setCover(galleryId: UUID, coverPhotoId: UUID?): Gallery =
        GalleryRepository.updateCover(galleryId, coverPhotoId)
            ?: throw IllegalStateException("Failed to update gallery cover")

    /** Порядок карточек: sort_order = индекс в списке; валидация входа — в роуте. */
    suspend fun reorder(ownerId: UUID, orderedIds: List<UUID>) = GalleryRepository.reorder(ownerId, orderedIds)

    /** Проверка PIN-кода по bcrypt-хэшу (блокирующий bcrypt — на IO). */
    suspend fun verifyPin(gallery: Gallery, pinCode: String): Boolean {
        val hash = gallery.pinHash ?: return false
        return withContext(Dispatchers.IO) { PasswordHasher.verify(pinCode, hash) }
    }

    private suspend fun normalizePin(pinCode: String?, isPrivate: Boolean, existingHash: String?): String? {
        val trimmed = pinCode?.trim()
        if (trimmed.isNullOrEmpty()) {
            // PIN не меняем; приватная галерея должна остаться с PIN
            if (isPrivate && existingHash == null) {
                throw GalleryValidationException("PIN code is required for private galleries")
            }
            return null
        }
        require(!isPrivate || Regex("^\\d{4}$").matches(trimmed)) {
            "PIN code must be exactly 4 digits"
        }
        return withContext(Dispatchers.IO) { PasswordHasher.hash(trimmed) }
    }

    private fun validateTitle(title: String) {
        require(title.isNotBlank()) { "Title is required" }
        require(title.length <= MAX_TITLE_LENGTH) { "Title must be at most $MAX_TITLE_LENGTH characters" }
    }

    private fun normalizeDescription(description: String?): String? =
        description?.trim()?.ifEmpty { null }

    private suspend fun generateUniqueSlug(title: String): String {
        val base = title
            .lowercase()
            .replace(Regex("[^a-z0-9]+"), "-")
            .trim('-')
            .ifEmpty { "gallery" }
            .take(80)
            .trim('-')

        var slug = base
        while (GalleryRepository.existsBySlug(slug)) {
            slug = "$base-${Random.nextInt(0x1000, 0xFFFF).toString(16)}"
        }
        return slug
    }

    companion object {
        const val MAX_TITLE_LENGTH = 100
        const val DEFAULT_CARDS_LIMIT = 24
    }
}
