package com.mypins.app.routes

import com.mypins.app.infrastructure.PasswordHasher
import com.mypins.app.model.AuthResponse
import com.mypins.app.model.LoginRequest
import com.mypins.app.model.UserSession
import com.mypins.app.repository.UserRepository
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
fun ApplicationCall.currentUser(): com.mypins.app.model.User? {
    val session = sessions.get<UserSession>() ?: return null
    return UserRepository.findById(UUID.fromString(session.userId))
}
