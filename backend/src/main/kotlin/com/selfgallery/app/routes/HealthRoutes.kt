package com.selfgallery.app.routes

import io.ktor.server.response.*
import io.ktor.server.routing.*
import java.time.Instant

fun Routing.configureHealthRoutes() {
    get("/api/health") {
        call.respond(mapOf(
            "status" to "ok",
            "timestamp" to Instant.now().toString()
        ))
    }
}
