package com.selfgallery.app.repository

import com.selfgallery.app.infrastructure.PasswordHasher
import com.selfgallery.app.model.User
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.transactions.transaction
import java.util.UUID

object Users : Table("users") {
    val id = uuid("id").autoGenerate()
    val email = varchar("email", 255).uniqueIndex()
    val passwordHash = varchar("password_hash", 255)

    override val primaryKey = PrimaryKey(id)
}

object UserRepository {
    fun create(email: String, password: String): User = transaction {
        val hash = PasswordHasher.hash(password)
        val id = UUID.randomUUID()
        Users.insert {
            it[Users.id] = id
            it[Users.email] = email
            it[Users.passwordHash] = hash
        }
        User(id, email, hash)
    }

    fun findByEmail(email: String): User? = transaction {
        Users.selectAll().where(Users.email eq email).singleOrNull()?.toUser()
    }

    fun findById(id: UUID): User? = transaction {
        Users.selectAll().where(Users.id eq id).singleOrNull()?.toUser()
    }

    private fun ResultRow.toUser() = User(
        id = this[Users.id],
        email = this[Users.email],
        passwordHash = this[Users.passwordHash],
    )

    fun createTable() = transaction {
        SchemaUtils.create(Users)
    }
}
