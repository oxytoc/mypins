package com.selfgallery.app.model

import kotlinx.serialization.Serializable

@Serializable
data class PresignRequest(val contentType: String)

@Serializable
data class PresignResponse(val uploadUrl: String, val key: String)

@Serializable
data class CommitRequest(val galleryId: String, val key: String)
