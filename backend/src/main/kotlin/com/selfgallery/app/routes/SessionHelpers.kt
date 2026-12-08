package com.selfgallery.app.routes

import com.selfgallery.app.model.GalleryAccessSession
import io.ktor.server.application.*
import io.ktor.server.sessions.*

/** Есть ли у клиента доступ к приватной галерее (PIN-кука или владелец). */
fun ApplicationCall.hasGalleryAccess(galleryId: String): Boolean {
    val user = currentUser()
    if (user != null) return true

    val session = sessions.get<GalleryAccessSession>() ?: return false
    return galleryId in session.ids
}

/** Выдать доступ к галерее (добавить id в PIN-куку). */
fun ApplicationCall.grantGalleryAccess(galleryId: String) {
    val existing = sessions.get<GalleryAccessSession>()?.ids ?: emptyList()
    sessions.set(GalleryAccessSession((existing + galleryId).distinct()))
}

const val GALLERY_ACCESS_COOKIE_NAME = "gallery_access"
const val GALLERY_ACCESS_MAX_AGE = 7 * 24 * 3600L
