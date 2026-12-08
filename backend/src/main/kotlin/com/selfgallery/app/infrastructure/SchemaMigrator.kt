package com.selfgallery.app.infrastructure

import com.selfgallery.app.repository.GalleryRepository
import com.selfgallery.app.repository.PhotoRepository
import com.selfgallery.app.repository.UserRepository
import org.jetbrains.exposed.sql.transactions.transaction
import org.slf4j.LoggerFactory

/**
 * Идемпотентная миграция при старте: дропаем legacy-таблицы Pinterest-клона
 * (демо-данные выбрасываются осознанно), убираем username из users,
 * создаём целевую схему (users, galleries, photos).
 */
object SchemaMigrator {
    private val log = LoggerFactory.getLogger(SchemaMigrator::class.java)

    fun migrate() {
        transaction {
            exec("DROP TABLE IF EXISTS pin_saves")
            exec("DROP TABLE IF EXISTS pins")
            exec("DROP TABLE IF EXISTS boards")
            // IF EXISTS на таблице: на свежей БД users ещё нет — ALTER без неё падает
            exec("ALTER TABLE IF EXISTS users DROP COLUMN IF EXISTS username")
        }
        UserRepository.createTable()
        GalleryRepository.createTable()
        PhotoRepository.createTable()
        // Колонки карточек (M4): на свежей БД уже созданы SchemaUtils.create,
        // на существующей — добавляем идемпотентным ALTER. FK galleries→photos
        // навешиваем отдельно (циклическая ссылка ломает порядок create):
        // DROP IF EXISTS + ADD делает шаг идемпотентным при каждом старте.
        transaction {
            exec("ALTER TABLE IF EXISTS galleries ADD COLUMN IF NOT EXISTS cover_photo_id uuid")
            exec("ALTER TABLE IF EXISTS galleries ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0")
            exec("ALTER TABLE galleries DROP CONSTRAINT IF EXISTS galleries_cover_photo_id_fk")
            exec("ALTER TABLE IF EXISTS galleries ADD CONSTRAINT galleries_cover_photo_id_fk FOREIGN KEY (cover_photo_id) REFERENCES photos(id) ON DELETE SET NULL")
            exec("CREATE INDEX IF NOT EXISTS galleries_sort_order_id_idx ON galleries (sort_order, id)")
            // Backfill sort_order на существующей БД (M4): пока все sort_order=0,
            // расставляем по created_at DESC, id ASC — как в админском списке.
            // Форма с коррелированным COUNT эквивалентна row_number() OVER
            // (ORDER BY created_at DESC, id ASC) - 1, но совместима и с H2
            // (UPDATE ... FROM — PostgreSQL-only). Guard max=0: после первого
            // reorder (max>0) шаг не срабатывает; одна галерея получает rn=0.
            exec(
                """
                UPDATE galleries g SET sort_order = (
                    SELECT COUNT(*) FROM galleries g2
                    WHERE g2.created_at > g.created_at
                       OR (g2.created_at = g.created_at AND g2.id < g.id)
                )
                WHERE (SELECT MAX(sort_order) FROM galleries) = 0
                """.trimIndent(),
            )
        }
        log.info("Schema migrated: users (no username), galleries (+cover_photo_id, sort_order), photos; legacy tables dropped")
    }
}
