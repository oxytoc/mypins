package com.selfgallery.app.repository

import com.selfgallery.app.model.Photo
import kotlinx.coroutines.Dispatchers
import org.jetbrains.exposed.sql.*
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.SqlExpressionBuilder.inList
import org.jetbrains.exposed.sql.javatime.CurrentDateTime
import org.jetbrains.exposed.sql.javatime.datetime
import org.jetbrains.exposed.sql.transactions.experimental.newSuspendedTransaction
import org.jetbrains.exposed.sql.transactions.transaction
import java.time.Instant
import java.time.LocalDateTime
import java.util.UUID

object Photos : Table("photos") {
    val id = uuid("id")
    val galleryId = uuid("gallery_id").references(Galleries.id, onDelete = ReferenceOption.CASCADE)
    val originalKey = text("original_key")
    val thumbKey = text("thumb_key")
    val width = integer("width").nullable()
    val height = integer("height").nullable()
    val createdAt = datetime("created_at").defaultExpression(CurrentDateTime)

    override val primaryKey = PrimaryKey(id)

    init {
        index("photos_created_at_id_idx", isUnique = false, createdAt, id)
        index("photos_gallery_id_idx", isUnique = false, galleryId)
    }
}

/** Keyset-курсор: opaque-строка "<createdAtMillis>:<uuid>". */
data class FeedCursor(val createdAt: LocalDateTime, val id: UUID) {
    fun encode(): String = "${createdAt.toInstant(UTC_OFFSET).toEpochMilli()}:${id}"

    companion object {
        fun decode(raw: String): FeedCursor? = try {
            val (ms, id) = raw.split(":", limit = 2)
            FeedCursor(LocalDateTime.ofInstant(Instant.ofEpochMilli(ms.toLong()), UTC_OFFSET), UUID.fromString(id))
        } catch (e: Exception) {
            null
        }

        private val UTC_OFFSET = java.time.ZoneOffset.UTC
    }
}

object PhotoRepository {
    fun createTable() = transaction {
        SchemaUtils.create(Photos)
    }

    fun create(
        galleryId: UUID,
        originalKey: String,
        thumbKey: String,
        width: Int?,
        height: Int?,
    ): Photo? = transaction {
        val id = UUID.randomUUID()
        Photos.insert {
            it[Photos.id] = id
            it[Photos.galleryId] = galleryId
            it[Photos.originalKey] = originalKey
            it[Photos.thumbKey] = thumbKey
            it[Photos.width] = width
            it[Photos.height] = height
        }
        selectById(id)?.toPhoto()
    }

    fun findById(id: UUID): Photo? = transaction {
        Photos
            .innerJoin(Galleries)
            .select(Photos.columns + Galleries.slug)
            .where(Photos.id eq id)
            .singleOrNull()
            ?.toPhoto()
    }

    /** Публичная лента: только фото из публичных галерей, keyset по (created_at, id) DESC. */
    fun publicFeed(cursor: FeedCursor?, limit: Int): List<Photo> = transaction {
        val query = Photos
            .innerJoin(Galleries)
            .select(Photos.columns + Galleries.slug)
            .where(Galleries.isPrivate eq false)
            .orderBy(Photos.createdAt, SortOrder.DESC)
            .orderBy(Photos.id, SortOrder.DESC)
            .limit(limit)

        if (cursor != null) {
            // строго "меньше" курсора: (created_at < c) OR (created_at = c AND id < c.id)
            val key = Op.build { (Photos.createdAt less cursor.createdAt) or ((Photos.createdAt eq cursor.createdAt) and (Photos.id less cursor.id)) }
            query.andWhere { key }
        }

        query.map { it.toPhoto() }
    }

    fun findByGalleryId(galleryId: UUID): List<Photo> = transaction {
        Photos
            .innerJoin(Galleries)
            .select(Photos.columns + Galleries.slug)
            .where(Photos.galleryId eq galleryId)
            .orderBy(Photos.createdAt, SortOrder.DESC)
            .map { it.toPhoto() }
    }

    fun findByGalleryIds(galleryIds: List<UUID>): Map<UUID, List<Photo>> = transaction {
        if (galleryIds.isEmpty()) return@transaction emptyMap()
        Photos
            .innerJoin(Galleries)
            .select(Photos.columns + Galleries.slug)
            .where(Photos.galleryId inList galleryIds)
            .orderBy(Photos.createdAt, SortOrder.DESC)
            .map { it.toPhoto() }
            .groupBy { it.galleryId }
    }

    /** Батч-выборка фото по ids (обложки карточек, без N+1). */
    suspend fun findByIds(ids: List<UUID>): Map<UUID, Photo> = newSuspendedTransaction(Dispatchers.IO) {
        if (ids.isEmpty()) return@newSuspendedTransaction emptyMap()
        Photos
            .innerJoin(Galleries)
            .select(Photos.columns + Galleries.slug)
            .where(Photos.id inList ids)
            .map { it.toPhoto() }
            .associateBy { it.id }
    }

    /**
     * Последнее фото каждой галереи одним запросом (fallback-обложки карточек):
     * row_number() OVER (PARTITION BY gallery_id ORDER BY created_at DESC, id DESC) = 1.
     * Совместимо с PostgreSQL и H2; не тянет все фото галерей.
     */
    suspend fun findLatestByGalleryIds(galleryIds: List<UUID>): Map<UUID, Photo> = newSuspendedTransaction(Dispatchers.IO) {
        if (galleryIds.isEmpty()) return@newSuspendedTransaction emptyMap()
        val rn = RowNumber().over()
            .partitionBy(Photos.galleryId)
            .orderBy(Photos.createdAt to SortOrder.DESC, Photos.id to SortOrder.DESC)
        val ranked = Photos
            .innerJoin(Galleries)
            .select(Photos.columns + Galleries.slug + rn.alias("rn"))
            .where(Photos.galleryId inList galleryIds)
            .alias("ranked")
        ranked.selectAll()
            .where { ranked[rn] eq 1L }
            .map { row ->
                Photo(
                    id = row[ranked[Photos.id]],
                    galleryId = row[ranked[Photos.galleryId]],
                    gallerySlug = row[ranked[Galleries.slug]],
                    originalKey = row[ranked[Photos.originalKey]],
                    thumbKey = row[ranked[Photos.thumbKey]],
                    width = row[ranked[Photos.width]],
                    height = row[ranked[Photos.height]],
                    createdAt = row[ranked[Photos.createdAt]],
                )
            }
            .associateBy { it.galleryId }
    }

    fun delete(id: UUID): Boolean = transaction {
        Photos.deleteWhere { Photos.id eq id } > 0
    }

    fun deleteByGalleryId(galleryId: UUID): List<Photo> = transaction {
        val removed = findByGalleryId(galleryId)
        Photos.deleteWhere { Photos.galleryId eq galleryId }
        removed
    }

    private fun Transaction.selectById(id: UUID): ResultRow? =
        Photos
            .innerJoin(Galleries)
            .select(Photos.columns + Galleries.slug)
            .where(Photos.id eq id)
            .singleOrNull()

    private fun ResultRow.toPhoto() = Photo(
        id = this[Photos.id],
        galleryId = this[Photos.galleryId],
        gallerySlug = this[Galleries.slug],
        originalKey = this[Photos.originalKey],
        thumbKey = this[Photos.thumbKey],
        width = this[Photos.width],
        height = this[Photos.height],
        createdAt = this[Photos.createdAt],
    )
}
