package resmap.platform

import com.atlassian.oai.validator.OpenApiInteractionValidator
import com.atlassian.oai.validator.model.Request
import com.atlassian.oai.validator.model.SimpleResponse
import io.swagger.v3.core.util.Json
import io.swagger.v3.parser.OpenAPIV3Parser
import java.io.File
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.context.TestConfiguration
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Primary
import org.springframework.test.web.servlet.MockMvc
import org.springframework.test.web.servlet.get

private const val KEY = "test-key-0123456789"

/**
 * The contract (protocol/platform-api/v1.yaml, ADR 0021 decision 5): the examples the
 * Python ingest tests against, and what this service really answers, both match it.
 */
@SpringBootTest(properties = ["platform.api-key=$KEY"])
@AutoConfigureMockMvc
class ContractTest(@Autowired private val mvc: MockMvc) {
    @TestConfiguration
    class FixedClock {
        @Bean @Primary
        fun fixedClock(): Clock = Clock.fixed(Instant.parse("2026-12-08T12:00:00Z"), ZoneOffset.UTC)
    }

    private val contract = File(System.getProperty("contract"))
    private val validator =
        OpenApiInteractionValidator.createForSpecificationUrl(contract.toURI().toString()).build()

    private fun assertValid(path: String, status: Int, body: String) {
        val response = SimpleResponse.Builder.status(status)
            .withContentType("application/json").withBody(body).build()
        val report = validator.validateResponse(path, Request.Method.GET, response)
        assertTrue(!report.hasErrors(), report.messages.joinToString("\n"))
    }

    @Test
    fun `the contract's examples match its own schema`() {
        val api = OpenAPIV3Parser().read(contract.path)
        val example = api.paths["/v1/inventory-readings"]!!.get.responses["200"]!!
            .content["application/json"]!!.examples["page"]!!.value
        assertValid("/v1/inventory-readings", 200, Json.mapper().writeValueAsString(example))
    }

    @Test
    fun `a page of readings matches the contract`() {
        val body = mvc.get("/v1/inventory-readings?limit=5") {
            header("Authorization", "Bearer $KEY")
        }.andReturn().response
        assertEquals(200, body.status)
        assertValid("/v1/inventory-readings", 200, body.contentAsString)
        assertTrue(body.contentAsString.contains("\"consent\":null"), "plant B's consent is explicit null")
    }

    @Test
    fun `without the key, 401 as the contract says`() {
        for (auth in listOf(null, "Bearer wrong-key-0123456789", KEY)) {
            val res = mvc.get("/v1/inventory-readings") {
                if (auth != null) header("Authorization", auth)
            }.andReturn().response
            assertEquals(401, res.status, "authorization: $auth")
            assertEquals("Bearer", res.getHeader("WWW-Authenticate"))
            assertValid("/v1/inventory-readings", 401, res.contentAsString)
        }
    }

    @Test
    fun `a cursor it did not issue, or a bad limit, is a 400`() {
        for (query in listOf("after=not-a-cursor", "limit=0", "limit=501", "limit=x")) {
            val res = mvc.get("/v1/inventory-readings?$query") {
                header("Authorization", "Bearer $KEY")
            }.andReturn().response
            assertEquals(400, res.status, query)
            assertValid("/v1/inventory-readings", 400, res.contentAsString)
        }
    }

    @Test
    fun `the check catches responses that break the contract (control)`() {
        val ok = mvc.get("/v1/inventory-readings?limit=1") {
            header("Authorization", "Bearer $KEY")
        }.andReturn().response.contentAsString
        val broken = listOf(
            ok.replace(Regex("\"quantity\":\"([0-9.]+)\""), "\"quantity\":$1"), // a float
            ok.replace("\"synthetic\":true", "\"synthetic\":false"),
            ok.replace("\"origin\":\"customer_data\"", "\"origin\":\"inferred\""),
            ok.replace("\"unit\":", "\"extra\":1,\"unit\":"),
        )
        for (body in broken) {
            assertTrue(body != ok)
            val response = SimpleResponse.Builder.status(200)
                .withContentType("application/json").withBody(body).build()
            val report = validator.validateResponse("/v1/inventory-readings", Request.Method.GET, response)
            assertTrue(report.hasErrors(), "not caught: $body")
        }
    }

    @Test
    fun `health needs no key`() {
        val res = mvc.get("/v1/health").andReturn().response
        assertEquals(200, res.status)
        assertValid("/v1/health", 200, res.contentAsString)
    }
}
