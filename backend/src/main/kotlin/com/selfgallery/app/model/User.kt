package com.selfgallery.app.model

import kotlinx.serialization.Serializable
import java.util.UUID

@Serializable
data class UserResponse(
    val id: String,
    val email: String,
)

data class User(
    val id: UUID,
    val email: String,
    val passwordHash: String,
) {
    fun toResponse() = UserResponse(
        id = id.toString(),
        email = email,
    )
}
