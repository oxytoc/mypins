package com.selfgallery.app.model

import com.selfgallery.app.infrastructure.ImageProcessor
import kotlinx.serialization.Serializable
import java.time.LocalDateTime
import java.util.UUID

@Serializable
data class GalleryResponse(
    val id: String,
    val slug: String,
    val title: String,
    val description: String?,
    val isPrivate: Boolean,
    val hasPinCode: Boolean,
    val hasAccess: Boolean,
    val coverPhotoId: String?,
    val createdAt: String,
)

@Serializable
data class CreateGalleryRequest(
    val title: String,
    val description: String? = null,
    val isPrivate: Boolean = false,
    val pinCode: String? = null,
)

@Serializable
data class UpdateGalleryRequest(
    val title: String? = null,
    val description: String? = null,
    val isPrivate: Boolean? = null,
    val pinCode: String? = null,
)

@Serializable
data class GalleryAccessRequest(val pinCode: String)

/** Тело PUT /api/admin/galleries/{id}/cover: null = сбросить обложку (auto-fallback). */
@Serializable
data class CoverRequest(val coverPhotoId: String? = null)

/** Тело PUT /api/admin/galleries/order: полный порядок галерей владельца. */
@Serializable
data class ReorderRequest(val ids: List<String>)

/** Обложка карточки публичной галереи (thumb выбранного или последнего фото). */
@Serializable
data class GalleryCoverResponse(
    val url: String,
    val width: Int?,
    val height: Int?,
)

@Serializable
data class GalleryCardResponse(
    val id: String,
    val slug: String,
    val title: String,
    val description: String?,
    val cover: GalleryCoverResponse?,
    val createdAt: String,
)

@Serializable
data class GalleryCardsResponse(
    val items: List<GalleryCardResponse>,
    val nextCursor: String?,
)

data class Gallery(
    val id: UUID,
    val ownerId: UUID,
    val title: String,
    val description: String?,
    val slug: String,
    val isPrivate: Boolean,
    val pinHash: String?,
    val coverPhotoId: UUID?,
    val sortOrder: Int,
    val createdAt: LocalDateTime,
) {
    /** hasAccess: публичная — всегда true; приватная — есть ли PIN-кука/владелец. */
    fun toResponse(hasAccess: Boolean = !isPrivate): GalleryResponse = GalleryResponse(
        id = id.toString(),
        slug = slug,
        title = title,
        description = description,
        isPrivate = isPrivate,
        hasPinCode = pinHash != null,
        hasAccess = if (isPrivate) hasAccess else true,
        coverPhotoId = coverPhotoId?.toString(),
        createdAt = createdAt.toString(),
    )

    /** Карточка публичной ленты; cover=null — фото нет вообще. */
    fun toCard(cover: Photo?): GalleryCardResponse = GalleryCardResponse(
        id = id.toString(),
        slug = slug,
        title = title,
        description = description,
        cover = cover?.let {
            GalleryCoverResponse(
                url = ImageProcessor.mediaUrl(it.thumbKey),
                width = it.width,
                height = it.height,
            )
        },
        createdAt = createdAt.toString(),
    )
}
