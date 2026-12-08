package com.selfgallery.app.infrastructure

import net.coobird.thumbnailator.Thumbnails
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream

enum class ImageType(val contentType: String, val extension: String) {
    JPEG("image/jpeg", "jpg"),
    PNG("image/png", "png"),
    GIF("image/gif", "gif"),
    WEBP("image/webp", "webp");

    companion object {
        fun detect(data: ByteArray): ImageType? = when {
            data.size >= 3 && data[0] == 0xFF.toByte() && data[1] == 0xD8.toByte() && data[2] == 0xFF.toByte() -> JPEG
            data.size >= 8 && data[0] == 0x89.toByte() && data[1] == 0x50.toByte() &&
                data[2] == 0x4E.toByte() && data[3] == 0x47.toByte() -> PNG
            data.size >= 6 && String(data, 0, 6, Charsets.US_ASCII).let { it == "GIF87a" || it == "GIF89a" } -> GIF
            data.size >= 12 && String(data, 0, 4, Charsets.US_ASCII) == "RIFF" &&
                String(data, 8, 4, Charsets.US_ASCII) == "WEBP" -> WEBP
            else -> null
        }
    }
}

data class ImageMetadata(val type: ImageType, val width: Int?, val height: Int?)

object ImageProcessor {
    /** Ключи в MinIO: оригинал photos/{uuid}.{ext}, thumb — всегда JPEG thumbs/{uuid}.jpg. */
    val MEDIA_KEY_PATTERN = Regex("^(photos|thumbs)/[0-9a-fA-F-]{36}\\.(jpg|jpeg|png|gif)$")

    fun mediaUrl(key: String): String = "/api/media/$key"

    /** Thumbnail 300px по ширине, всегда JPEG (thumbnailator не пишет WebP). */
    fun thumbnail(source: ByteArray): ByteArray =
        ByteArrayOutputStream().use { out ->
            Thumbnails.of(ByteArrayInputStream(source))
                .width(300)
                .outputFormat("jpg")
                .outputQuality(0.85)
                .toOutputStream(out)
            out.toByteArray()
        }

    fun isInternalMediaUrl(url: String): Boolean =
        url.startsWith("/api/media/") && MEDIA_KEY_PATTERN.matches(url.removePrefix("/api/media/"))

    fun inspect(data: ByteArray): ImageMetadata? {
        val type = ImageType.detect(data) ?: return null
        val (width, height) = when (type) {
            ImageType.PNG -> pngSize(data)
            ImageType.GIF -> gifSize(data)
            ImageType.JPEG -> jpegSize(data)
            ImageType.WEBP -> webpSize(data)
        }
        return ImageMetadata(type, width, height)
    }

    private fun pngSize(data: ByteArray): Pair<Int?, Int?> {
        if (data.size < 24) return null to null
        return be32(data, 16) to be32(data, 20)
    }

    private fun gifSize(data: ByteArray): Pair<Int?, Int?> {
        if (data.size < 10) return null to null
        return le16(data, 6) to le16(data, 8)
    }

    private fun jpegSize(data: ByteArray): Pair<Int?, Int?> {
        var i = 2
        while (i + 4 < data.size) {
            if (data[i] != 0xFF.toByte()) {
                i++
                continue
            }
            val marker = data[i + 1].toInt() and 0xFF
            if (marker == 0xFF || marker == 0x00) {
                i++
                continue
            }
            if (marker in 0xD0..0xD9 || marker == 0x01) {
                i += 2
                continue
            }
            val length = be16(data, i + 2) ?: break
            val isSof = marker in 0xC0..0xCF && marker != 0xC4 && marker != 0xC8 && marker != 0xCC
            if (isSof) {
                if (i + 9 >= data.size) break
                return be16(data, i + 7) to be16(data, i + 5)
            }
            i += 2 + length
        }
        return null to null
    }

    private fun webpSize(data: ByteArray): Pair<Int?, Int?> {
        if (data.size < 30) return null to null
        return when (String(data, 12, 4, Charsets.US_ASCII)) {
            "VP8 " -> {
                val width = (be16(data, 26) ?: return null to null) and 0x3FFF
                val height = (be16(data, 28) ?: return null to null) and 0x3FFF
                width to height
            }
            "VP8L" -> {
                val b0 = data[21].toLong() and 0xFF
                val b1 = data[22].toLong() and 0xFF
                val b2 = data[23].toLong() and 0xFF
                val b3 = data[24].toLong() and 0xFF
                val bits = b0 or (b1 shl 8) or (b2 shl 16) or (b3 shl 24)
                val width = ((bits and 0x3FFF) + 1).toInt()
                val height = (((bits shr 14) and 0x3FFF) + 1).toInt()
                width to height
            }
            "VP8X" -> {
                val width = (le24(data, 16) ?: return null to null) + 1
                val height = (le24(data, 19) ?: return null to null) + 1
                width to height
            }
            else -> null to null
        }
    }

    private fun be16(data: ByteArray, offset: Int): Int? {
        if (offset + 2 > data.size) return null
        return ((data[offset].toInt() and 0xFF) shl 8) or (data[offset + 1].toInt() and 0xFF)
    }

    private fun be32(data: ByteArray, offset: Int): Int? {
        if (offset + 4 > data.size) return null
        return ((data[offset].toInt() and 0xFF) shl 24) or
            ((data[offset + 1].toInt() and 0xFF) shl 16) or
            ((data[offset + 2].toInt() and 0xFF) shl 8) or
            (data[offset + 3].toInt() and 0xFF)
    }

    private fun le16(data: ByteArray, offset: Int): Int? {
        if (offset + 2 > data.size) return null
        return (data[offset].toInt() and 0xFF) or ((data[offset + 1].toInt() and 0xFF) shl 8)
    }

    private fun le24(data: ByteArray, offset: Int): Int? {
        if (offset + 3 > data.size) return null
        return (data[offset].toInt() and 0xFF) or
            ((data[offset + 1].toInt() and 0xFF) shl 8) or
            ((data[offset + 2].toInt() and 0xFF) shl 16)
    }
}
