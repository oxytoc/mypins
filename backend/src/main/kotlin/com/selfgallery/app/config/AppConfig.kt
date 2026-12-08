package com.selfgallery.app.config

object AppConfig {
    val port by lazy { env("PORT", "8080").toInt() }
    val dbUrl by lazy { env("DB_URL", "jdbc:postgresql://localhost:5432/pinterest") }
    val dbUser by lazy { env("DB_USER", "pinterest") }
    val dbPassword by lazy { env("DB_PASSWORD", "pinterest_dev") }
    val dbMaxPoolSize by lazy { env("DB_POOL_SIZE", "10").toInt() }

    val sessionSecret by lazy { env("SESSION_SECRET", "super-secret-key-change-in-production-32-chars!") }
    val sessionCookieName by lazy { env("SESSION_COOKIE", "session") }
    val galleryAccessCookieName by lazy { env("GALLERY_ACCESS_COOKIE", "gallery_access") }

    val adminEmail by lazy { env("ADMIN_EMAIL", "admin@selfpins.local") }
    val adminPassword by lazy { env("ADMIN_PASSWORD", "admin123") }

    val minioEndpoint by lazy { env("MINIO_ENDPOINT", "http://localhost:9000") }
    val minioAccessKey by lazy { env("MINIO_ACCESS_KEY", "minioadmin") }
    val minioSecretKey by lazy { env("MINIO_SECRET_KEY", "minioadmin") }
    val minioBucket by lazy { env("MINIO_BUCKET", "pinme-images") }

    val uploadMaxSizeBytes by lazy { env("UPLOAD_MAX_SIZE_MB", "10").toLong() * 1024 * 1024 }

    private fun env(key: String, default: String): String =
        System.getenv(key) ?: default
}
