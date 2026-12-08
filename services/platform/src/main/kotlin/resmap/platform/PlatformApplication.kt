package resmap.platform

import jakarta.servlet.FilterChain
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import java.security.MessageDigest
import java.time.Clock
import java.time.LocalDate
import org.springframework.boot.autoconfigure.SpringBootApplication
import org.springframework.boot.context.properties.ConfigurationProperties
import org.springframework.boot.context.properties.EnableConfigurationProperties
import org.springframework.boot.runApplication
import org.springframework.context.annotation.Bean
import org.springframework.http.HttpStatus
import org.springframework.http.ResponseEntity
import org.springframework.stereotype.Component
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.RequestParam
import org.springframework.web.bind.annotation.RestController
import org.springframework.web.filter.OncePerRequestFilter

/**
 * Stand-in for a corporate supply-chain platform (ADR 0021): serves synthetic inventory
 * readings its customers reported, per protocol/platform-api/v1.yaml. Nothing here claims
 * how any real platform works.
 */
@SpringBootApplication
@EnableConfigurationProperties(PlatformProperties::class)
class PlatformApplication {
    @Bean fun clock(): Clock = Clock.systemUTC()

    @Bean
    fun readings(p: PlatformProperties) = ReadingGenerator(p.seed, p.anchor, p.consentScope)
}

fun main(args: Array<String>) {
    runApplication<PlatformApplication>(*args)
}

@ConfigurationProperties("platform")
data class PlatformProperties(
    /** The bearer key the resilience map's ingest presents (PoC; mTLS in production) */
    val apiKey: String,
    val seed: Long = 20261208,
    /** Readings start ten weeks before this day */
    val anchor: LocalDate = LocalDate.parse("2026-12-07"),
    /** The public-sector deployment consents are given for */
    val consentScope: String = "public-sector:resmap-demo",
) {
    init {
        require(apiKey.length >= 16) { "platform.api-key must be at least 16 characters" }
    }
}

data class ErrorBody(val error: String)

@RestController
class ReadingsController(private val readings: ReadingGenerator, private val clock: Clock) {
    @GetMapping("/v1/inventory-readings")
    fun list(
        @RequestParam(required = false) after: String?,
        @RequestParam(required = false) limit: String?,
    ): ResponseEntity<Any> {
        val n = (limit ?: "100").toIntOrNull()
        if (n == null || n !in 1..500)
            return ResponseEntity.badRequest().body(ErrorBody("limit must be 1 to 500"))
        val cursor = after?.let { Cursor.decode(it) ?: return ResponseEntity.badRequest().body(ErrorBody("unknown cursor")) }
        return ResponseEntity.ok(readings.page(clock.instant(), cursor, n))
    }

    @GetMapping("/v1/health")
    fun health() = mapOf("status" to "ok")
}

/** Every route but health needs the consumer's key; compared in constant time. */
@Component
class ApiKeyFilter(properties: PlatformProperties) : OncePerRequestFilter() {
    private val expected = "Bearer ${properties.apiKey}".toByteArray()

    override fun shouldNotFilter(request: HttpServletRequest) = request.requestURI == "/v1/health"

    override fun doFilterInternal(
        request: HttpServletRequest,
        response: HttpServletResponse,
        chain: FilterChain,
    ) {
        val given = (request.getHeader("Authorization") ?: "").toByteArray()
        if (MessageDigest.isEqual(given, expected)) return chain.doFilter(request, response)
        response.status = HttpStatus.UNAUTHORIZED.value()
        response.setHeader("WWW-Authenticate", "Bearer")
        response.contentType = "application/json"
        response.writer.write("""{"error":"a valid bearer key is required"}""")
    }
}
