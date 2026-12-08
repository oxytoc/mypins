package com.selfgallery.app.routes

import com.selfgallery.app.infrastructure.PasswordHasher
import com.selfgallery.app.model.AuthResponse
import com.selfgallery.app.model.LoginRequest
import com.selfgallery.app.model.UserSession
import com.selfgallery.app.repository.UserRepository
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import io.ktor.server.sessions.*
import java.util.UUID

fun Routing.configureAuthRoutes() {
    post("/api/auth/login") {
        val body = call.receive<LoginRequest>()

        val user = UserRepository.findByEmail(body.email)
        if (user == null || !PasswordHasher.verify(body.password, user.passwordHash)) {
            call.respond(HttpStatusCode.Unauthorized, mapOf("error" to "Invalid email or password"))
            return@post
        }

        call.sessions.set(UserSession(userId = user.id.toString()))
        call.respond(AuthResponse(user = user.toResponse(), message = "Logged in"))
    }

    post("/api/auth/logout") {
        call.sessions.clear<UserSession>()
        call.respond(mapOf("message" to "Logged out"))
    }

    get("/api/auth/me") {
        val user = call.currentUser() ?: run {
            call.respond(HttpStatusCode.Unauthorized, mapOf("error" to "Not authenticated"))
            return@get
        }
        call.respond(AuthResponse(user = user.toResponse()))
    }
}

/** Текущий пользователь по сессии; null, если сессии нет или пользователь удалён. */
fun ApplicationCall.currentUser(): com.selfgallery.app.model.User? {
    val session = sessions.get<UserSession>() ?: return null
    return UserRepository.findById(UUID.fromString(session.userId))
}
