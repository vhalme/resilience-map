package resmap.platform

import java.math.BigDecimal
import java.time.Instant
import java.time.LocalDate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The synthetic feed (SPEC C2a, ADR 0021 decision 8): deterministic, filling over time. */
class ReadingGeneratorTest {
    private val anchor = LocalDate.parse("2026-12-07")
    private fun generator() = ReadingGenerator(20261208, anchor, "public-sector:resmap-demo")
    /** The anchor day: its own count is reported tomorrow at 08:00 */
    private val now = Instant.parse("2026-12-07T12:00:00Z")

    @Test
    fun `the same seed gives the same readings`() {
        assertEquals(generator().all, generator().all)
        val other = ReadingGenerator(7, anchor, "public-sector:resmap-demo").all
        assertTrue(generator().all.map { it.quantity } != other.map { it.quantity })
    }

    @Test
    fun `ten weekly readings per site have been reported by the anchor's week`() {
        val served = generator().page(now, null, 500).items
        assertEquals(setOf("PS-1001", "PS-1002", "PS-2040"), served.map { it.platformSiteId }.toSet())
        for ((_, readings) in served.groupBy { it.platformSiteId }) {
            // anchor - 10 weeks ... anchor - 1 week; the anchor's own count is reported tomorrow
            assertEquals(10, readings.size)
            assertEquals(anchor.minusWeeks(1), readings.maxOf { it.asOf })
        }
    }

    @Test
    fun `paging with the cursor returns every reading once, in feed order`() {
        val g = generator()
        val pages = generateSequence(g.page(now, null, 7)) { prev ->
            prev.nextCursor?.let { g.page(now, Cursor.decode(it), 7) }?.takeIf { it.items.isNotEmpty() }
        }.toList()
        val paged = pages.flatMap { it.items }
        assertEquals(g.page(now, null, 500).items, paged)
        assertEquals(paged.sortedWith(ReadingGenerator.FEED_ORDER), paged)
    }

    @Test
    fun `polling from the last cursor later returns only the new readings`() {
        val g = generator()
        val first = g.page(now, null, 500)
        val nextDay = now.plusSeconds(86_400)
        val later = g.page(nextDay, Cursor.decode(first.nextCursor!!), 500).items
        assertEquals(3, later.size) // the anchor's own count, one per site
        assertTrue(later.all { it.asOf == anchor })
        assertTrue(g.page(nextDay, Cursor.decode(g.page(nextDay, null, 500).nextCursor!!), 500).items.isEmpty())
    }

    @Test
    fun `plant B never carries consent, and every reading is synthetic customer data`() {
        val all = generator().all
        assertTrue(all.filter { it.platformSiteId == "PS-1002" }.all { it.consent == null })
        assertTrue(all.filter { it.platformSiteId != "PS-1002" }.all { it.consent != null })
        assertTrue(all.all { it.synthetic && it.origin == "customer_data" })
        assertTrue(all.all { BigDecimal(it.quantity) >= BigDecimal.ZERO })
        assertTrue(all.all { it.company.name.startsWith("Demo") && it.siteName.startsWith("Demo") })
    }

    @Test
    fun `a cursor round-trips, and a foreign one is refused`() {
        val c = Cursor.of(generator().all.first())
        assertEquals(c, Cursor.decode(c.encode()))
        assertNull(Cursor.decode("not-a-cursor"))
        assertNull(Cursor.decode("MjAyNnx4"))
    }
}
