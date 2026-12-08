package com.selfgallery.app.repository

import com.selfgallery.app.model.Gallery
import kotlinx.coroutines.Dispatchers
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.javatime.CurrentDateTime
import org.jetbrains.exposed.sql.javatime.datetime
import org.jetbrains.exposed.sql.transactions.experimental.newSuspendedTransaction
import org.jetbrains.exposed.sql.transactions.transaction
import java.util.UUID

object Galleries : Table("galleries") {
    val id = uuid("id")
    val ownerId = uuid("owner_id").references(Users.id)
    val title = varchar("title", 100)
    val description = text("description").nullable()
    val slug = varchar("slug", 120).uniqueIndex()
    val isPrivate = bool("is_private").default(false)
    val pinCode = varchar("pin_code", 255).nullable()

    // FK на photos добавляется в SchemaMigrator: .references() здесь дал бы
    // циклическую ссылку galleries↔photos и сломал порядок SchemaUtils.create.
    val coverPhotoId = uuid("cover_photo_id").nullable()
    val sortOrder = integer("sort_order").default(0)
    val createdAt = datetime("created_at").defaultExpression(CurrentDateTime)

    override val primaryKey = PrimaryKey(id)

    init {
        // Keyset-пагинация карточек по (sort_order, id)
        index("galleries_sort_order_id_idx", isUnique = false, sortOrder, id)
    }
}

/** Keyset-курсор карточек: opaque-строка "<sortOrder>:<uuid>". */
data class CardsCursor(val sortOrder: Int, val id: UUID) {
    fun encode(): String = "$sortOrder:$id"

    companion object {
        fun decode(raw: String): CardsCursor? = try {
            val (order, id) = raw.split(":", limit = 2)
            CardsCursor(order.toInt(), UUID.fromString(id))
        } catch (e: Exception) {
            null
        }
    }
}

object GalleryRepository {
    /** Только для старта (SchemaMigrator); блокирующая транзакция вне event loop. */
    fun createTable() = transaction {
        SchemaUtils.create(Galleries)
    }

    suspend fun create(ownerId: UUID, title: String, description: String?, slug: String, isPrivate: Boolean, pinHash: String?): Gallery? = newSuspendedTransaction(Dispatchers.IO) {
        val id = UUID.randomUUID()
        // Новая галерея — в конец порядка (max sort_order + 1)
        val nextOrder = (Galleries.select(Galleries.sortOrder.max()).single()[Galleries.sortOrder.max()] ?: -1) + 1
        Galleries.insert {
            it[Galleries.id] = id
            it[Galleries.ownerId] = ownerId
            it[Galleries.title] = title
            it[Galleries.description] = description
            it[Galleries.slug] = slug
            it[Galleries.isPrivate] = isPrivate
            it[Galleries.pinCode] = pinHash
            it[Galleries.sortOrder] = nextOrder
        }
        selectById(id)?.toGallery()
    }

    suspend fun findById(id: UUID): Gallery? = newSuspendedTransaction(Dispatchers.IO) {
        Galleries.selectAll().where(Galleries.id eq id).singleOrNull()?.toGallery()
    }

    suspend fun findBySlug(slug: String): Gallery? = newSuspendedTransaction(Dispatchers.IO) {
        Galleries.selectAll().where(Galleries.slug eq slug).singleOrNull()?.toGallery()
    }

    /** Админский список: порядок совпадает с публичной лентой карточек. */
    suspend fun findByOwnerId(ownerId: UUID): List<Gallery> = newSuspendedTransaction(Dispatchers.IO) {
        Galleries.selectAll()
            .where(Galleries.ownerId eq ownerId)
            .orderBy(Galleries.sortOrder, SortOrder.ASC)
            .orderBy(Galleries.createdAt, SortOrder.DESC)
            .orderBy(Galleries.id, SortOrder.ASC)
            .map { it.toGallery() }
    }

    /** Публичные карточки: keyset по (sort_order, id) ASC. */
    suspend fun publicCards(cursor: CardsCursor?, limit: Int): List<Gallery> = newSuspendedTransaction(Dispatchers.IO) {
        val query = Galleries.selectAll()
            .where(Galleries.isPrivate eq false)
            .orderBy(Galleries.sortOrder, SortOrder.ASC)
            .orderBy(Galleries.id, SortOrder.ASC)
            .limit(limit)

        if (cursor != null) {
            // строго "больше" курсора: (sort_order > c) OR (sort_order = c AND id > c.id)
            val key = Op.build { (Galleries.sortOrder greater cursor.sortOrder) or ((Galleries.sortOrder eq cursor.sortOrder) and (Galleries.id greater cursor.id)) }
            query.andWhere { key }
        }

        query.map { it.toGallery() }
    }

    suspend fun existsBySlug(slug: String): Boolean = newSuspendedTransaction(Dispatchers.IO) {
        Galleries.selectAll().where(Galleries.slug eq slug).any()
    }

    suspend fun update(id: UUID, title: String, description: String?, isPrivate: Boolean, pinHash: String?): Gallery? = newSuspendedTransaction(Dispatchers.IO) {
        val updated = Galleries.update({ Galleries.id eq id }) {
            it[Galleries.title] = title
            it[Galleries.description] = description
            it[Galleries.isPrivate] = isPrivate
            if (pinHash != null) it[Galleries.pinCode] = pinHash
        }
        if (updated > 0) selectById(id)?.toGallery() else null
    }

    /** Обложка: null = сброс (карточка возьмёт последнее фото). */
    suspend fun updateCover(id: UUID, coverPhotoId: UUID?): Gallery? = newSuspendedTransaction(Dispatchers.IO) {
        val updated = Galleries.update({ Galleries.id eq id }) {
            it[Galleries.coverPhotoId] = coverPhotoId
        }
        if (updated > 0) selectById(id)?.toGallery() else null
    }

    /**
     * Порядок галерей владельца: orderedIds получают sort_order = индекс;
     * остальные — последующие индексы в текущем порядке. Одна транзакция.
     */
    suspend fun reorder(ownerId: UUID, orderedIds: List<UUID>) = newSuspendedTransaction(Dispatchers.IO) {
        val owned = Galleries.selectAll()
            .where(Galleries.ownerId eq ownerId)
            .orderBy(Galleries.sortOrder, SortOrder.ASC)
            .orderBy(Galleries.createdAt, SortOrder.DESC)
            .orderBy(Galleries.id, SortOrder.ASC)
            .map { it[Galleries.id] }
        val orderedSet = orderedIds.toSet()
        val full = orderedIds + owned.filter { it !in orderedSet }
        full.forEachIndexed { index, galleryId ->
            Galleries.update({ Galleries.id eq galleryId }) { it[Galleries.sortOrder] = index }
        }
    }

    suspend fun delete(id: UUID): Boolean = newSuspendedTransaction(Dispatchers.IO) {
        Galleries.deleteWhere { Galleries.id eq id } > 0
    }

    private fun Transaction.selectById(id: UUID): ResultRow? =
        Galleries.selectAll().where(Galleries.id eq id).singleOrNull()

    private fun ResultRow.toGallery() = Gallery(
        id = this[Galleries.id],
        ownerId = this[Galleries.ownerId],
        title = this[Galleries.title],
        description = this[Galleries.description],
        slug = this[Galleries.slug],
        isPrivate = this[Galleries.isPrivate],
        pinHash = this[Galleries.pinCode],
        coverPhotoId = this[Galleries.coverPhotoId],
        sortOrder = this[Galleries.sortOrder],
        createdAt = this[Galleries.createdAt],
    )
}
