package com.selfgallery.app.model

import com.selfgallery.app.infrastructure.ImageProcessor
import kotlinx.serialization.Serializable
import java.time.LocalDateTime
import java.util.UUID

@Serializable
data class PhotoResponse(
    val id: String,
    val galleryId: String,
    val gallerySlug: String,
    val originalUrl: String,
    val thumbUrl: String,
    val width: Int?,
    val height: Int?,
    val createdAt: String,
)

@Serializable
data class PhotoFeedResponse(
    val items: List<PhotoResponse>,
    val nextCursor: String?,
)

data class Photo(
    val id: UUID,
    val galleryId: UUID,
    val gallerySlug: String,
    val originalKey: String,
    val thumbKey: String,
    val width: Int?,
    val height: Int?,
    val createdAt: LocalDateTime,
) {
    fun toResponse() = PhotoResponse(
        id = id.toString(),
        galleryId = galleryId.toString(),
        gallerySlug = gallerySlug,
        originalUrl = ImageProcessor.mediaUrl(originalKey),
        thumbUrl = ImageProcessor.mediaUrl(thumbKey),
        width = width,
        height = height,
        createdAt = createdAt.toString(),
    )
}
