package com.selfgallery.app.repository

import java.util.UUID
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class CardsCursorTest {
    @Test
    fun `encode-decode roundtrip`() {
        val cursor = CardsCursor(sortOrder = 7, id = UUID.randomUUID())
        val decoded = CardsCursor.decode(cursor.encode())
        assertEquals(cursor, decoded)
    }

    @Test
    fun `encode format is sortOrder colon uuid`() {
        val id = UUID.randomUUID()
        assertEquals("3:$id", CardsCursor(3, id).encode())
    }

    @Test
    fun `zero and negative sort order roundtrip`() {
        for (order in listOf(0, -1, Int.MAX_VALUE)) {
            val cursor = CardsCursor(order, UUID.randomUUID())
            assertEquals(cursor, CardsCursor.decode(cursor.encode()))
        }
    }

    @Test
    fun `broken strings decode to null`() {
        val broken = listOf(
            "",
            "abc",
            "0:not-a-uuid",
            "x:${UUID.randomUUID()}",
            "1:${UUID.randomUUID()}:extra",
            ":${UUID.randomUUID()}",
            "1:",
        )
        for (raw in broken) {
            assertNull(CardsCursor.decode(raw), "expected null for '$raw'")
        }
    }
}
