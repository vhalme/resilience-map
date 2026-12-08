package resmap.platform

import java.math.BigDecimal
import java.math.RoundingMode
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.util.Base64
import java.util.SplittableRandom
import java.util.UUID

/** One inventory reading, in the platform's own terms (protocol/platform-api/v1.yaml). */
data class Reading(
    val readingId: UUID,
    val platformSiteId: String,
    val siteName: String,
    val company: Company,
    val material: String,
    /** Decimal string, never a float: no rounding on the way */
    val quantity: String,
    val unit: String,
    val asOf: LocalDate,
    val reportedAt: Instant,
    val origin: String = "customer_data",
    val consent: Consent?,
    val synthetic: Boolean = true,
)

data class Company(val platformCompanyId: String, val name: String)

data class Consent(val ref: String, val scope: String, val grantedAt: Instant)

data class ReadingPage(val items: List<Reading>, val nextCursor: String?)

/**
 * Synthetic customers and their weekly stock counts (SPEC C2a, ADR 0021 decision 8): the
 * same seed and anchor give the same readings, byte for byte. Readings are dated weekly
 * from ten weeks before the anchor; one is "reported" the day after its count, so the feed
 * fills over time as the clock passes each report.
 *
 * Stock moves as a mean-reverting walk around each site's level (AR(1), 0.85 per week,
 * 6% shocks): plausible counts, nothing more. No real company, place or figure.
 */
class ReadingGenerator(seed: Long, anchor: LocalDate, consentScope: String) {
    private data class Site(
        val id: String,
        val name: String,
        val company: Company,
        val level: Double,
        val consent: Consent?,
    )

    private val wafers = Company("PC-17", "Demo Wafer Works")
    private val sites = listOf(
        // Consented for this deployment: the reading the resilience map will use
        Site("PS-1001", "Demo Wafer Works, plant A", wafers, 700.0,
            Consent("consent-pc17-2026-01", consentScope, Instant.parse("2026-09-01T00:00:00Z"))),
        // A customer that has not consented: ingest must drop every reading
        Site("PS-1002", "Demo Wafer Works, plant B", wafers, 400.0, null),
        // Consented, but a site the resilience map has no mapping for: dropped as unmapped
        Site("PS-2040", "Demo Photonics Lab", Company("PC-31", "Demo Photonics"), 60.0,
            Consent("consent-pc31-2026-04", consentScope, Instant.parse("2026-10-15T00:00:00Z"))),
    )

    /** Every reading the stand-in will ever serve, in feed order */
    val all: List<Reading> = sites.flatMapIndexed { i, site ->
        val random = SplittableRandom(seed * 31 + i)
        var deviation = 0.0
        (0 until WEEKS_BEFORE + WEEKS_AFTER).map { week ->
            deviation = (0.85 * deviation + 0.06 * random.nextGaussian()).coerceIn(-0.6, 0.6)
            val asOf = anchor.minusWeeks(WEEKS_BEFORE.toLong()).plusWeeks(week.toLong())
            Reading(
                readingId = UUID.nameUUIDFromBytes("$seed/${site.id}/$asOf".toByteArray()),
                platformSiteId = site.id,
                siteName = site.name,
                company = site.company,
                material = "gallium",
                quantity = BigDecimal(site.level * (1 + deviation))
                    .setScale(1, RoundingMode.HALF_EVEN).stripTrailingZeros().toPlainString(),
                unit = "kg",
                asOf = asOf,
                reportedAt = asOf.plusDays(1).atTime(8, 0).toInstant(ZoneOffset.UTC),
                consent = site.consent,
            )
        }
    }.sortedWith(FEED_ORDER)

    /** Readings reported by `now`, after `after`, at most `limit`. */
    fun page(now: Instant, after: Cursor?, limit: Int): ReadingPage {
        val items = all.asSequence()
            .filter { !it.reportedAt.isAfter(now) }
            .filter { after == null || Cursor.of(it) > after }
            .take(limit)
            .toList()
        return ReadingPage(items, items.lastOrNull()?.let { Cursor.of(it).encode() })
    }

    companion object {
        const val WEEKS_BEFORE = 10
        const val WEEKS_AFTER = 104
        val FEED_ORDER: Comparator<Reading> =
            compareBy<Reading>({ it.reportedAt }, { it.readingId.toString() })
    }
}

/** Keyset position in the feed: opaque to clients, stable as new readings arrive. */
data class Cursor(val reportedAt: Instant, val readingId: String) : Comparable<Cursor> {
    override fun compareTo(other: Cursor): Int =
        compareValuesBy(this, other, { it.reportedAt }, { it.readingId })

    fun encode(): String =
        Base64.getUrlEncoder().withoutPadding().encodeToString("$reportedAt|$readingId".toByteArray())

    companion object {
        fun of(r: Reading) = Cursor(r.reportedAt, r.readingId.toString())

        /** null if it is not a cursor this service issued */
        fun decode(s: String): Cursor? = runCatching {
            val (at, id) = String(Base64.getUrlDecoder().decode(s)).split('|', limit = 2)
            Cursor(Instant.parse(at), UUID.fromString(id).toString())
        }.getOrNull()
    }
}
