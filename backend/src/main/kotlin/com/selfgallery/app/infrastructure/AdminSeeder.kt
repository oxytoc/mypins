package com.selfgallery.app.infrastructure

import com.selfgallery.app.config.AppConfig
import com.selfgallery.app.repository.UserRepository
import org.slf4j.LoggerFactory

/** Создаёт фотографа-админа из env при старте, если пользователя с таким email ещё нет. */
object AdminSeeder {
    private val log = LoggerFactory.getLogger(AdminSeeder::class.java)

    fun seedIfMissing() {
        val email = AppConfig.adminEmail
        if (UserRepository.findByEmail(email) != null) {
            log.info("Admin '$email' already exists, skipping seed")
            return
        }
        UserRepository.create(email, AppConfig.adminPassword)
        log.info("Seeded admin '$email'")
    }
}
