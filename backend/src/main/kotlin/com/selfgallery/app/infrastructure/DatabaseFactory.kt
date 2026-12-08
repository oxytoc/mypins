package com.selfgallery.app.infrastructure

import com.selfgallery.app.config.AppConfig
import com.zaxxer.hikari.HikariConfig
import com.zaxxer.hikari.HikariDataSource
import org.jetbrains.exposed.sql.Database
import org.slf4j.LoggerFactory

object DatabaseFactory {
    private val log = LoggerFactory.getLogger(DatabaseFactory::class.java)

    fun init() {
        try {
            val config = HikariConfig().apply {
                jdbcUrl = AppConfig.dbUrl
                username = AppConfig.dbUser
                password = AppConfig.dbPassword
                maximumPoolSize = AppConfig.dbMaxPoolSize
                driverClassName = "org.postgresql.Driver"
                isAutoCommit = false
                initializationFailTimeout = 3000
                validate()
            }

            val dataSource = HikariDataSource(config)
            Database.connect(dataSource)
            log.info("Database connected successfully")
        } catch (e: Exception) {
            log.warn("Database not available, starting without DB: ${e.message}")
        }
    }
}
