package com.selfgallery.app.model

import kotlinx.serialization.Serializable

@Serializable
data class LoginRequest(val email: String, val password: String)

@Serializable
data class AuthResponse(val user: UserResponse, val message: String = "ok")

@Serializable
data class UserSession(val userId: String)

/** Кука доступа к приватным галереям: список id галерей, к которым выдан доступ. */
@Serializable
data class GalleryAccessSession(val ids: List<String>)
