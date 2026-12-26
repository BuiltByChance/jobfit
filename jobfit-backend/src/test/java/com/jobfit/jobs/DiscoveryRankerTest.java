package com.jobfit.jobs;

import com.fasterxml.jackson.databind.JsonNode;
import com.jobfit.ApiTest;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.UnaryOperator;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class DiscoveryRankerTest extends ApiTest {
    private static final HttpServer server = listen();
    private final AtomicInteger calls = new AtomicInteger();
    private volatile JsonNode request;
    private volatile int statusCode = 200;
    private volatile UnaryOperator<String> transform = s -> s;

    private static HttpServer listen() {
        try {
            var listener = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 2);
            listener.start();
            return listener;
        } catch (IOException ex) { throw new IllegalStateException(ex); }
    }

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("jobfit.ranker.url", () -> "http://127.0.0.1:" + server.getAddress().getPort());
    }

    @AfterAll static void close() { server.stop(0); }

    @BeforeEach void ranker() {
        try { server.removeContext("/v1/bm25f"); } catch (IllegalArgumentException absent) { }
        server.createContext("/v1/bm25f", exchange -> {
            try (exchange) {
                calls.incrementAndGet();
                request = json.readTree(exchange.getRequestBody());
                var candidates = request.get("eligible");
                var hit = Map.of("id", 24, "score", 2.75, "evidence", List.of(
                        Map.of("token", "java", "document_frequency", 5, "idf", 1.5,
                                "fields", Map.of("职位", 1, "技能", 1),
                                "adjusted_tf", 4.12, "contribution", 2.75)));
                var reply = json.createObjectNode().put("model", "bm25f").put("candidates", candidates.size())
                        .put("corpus", request.get("documents").size()).put("page", 1)
                        .put("size", request.get("size").asInt()).put("total", 1);
                reply.putArray("terms").add("java");
                reply.putArray("unknown");
                reply.putArray("items").add(json.valueToTree(hit));
                var headers = exchange.getRequestHeaders();
                if (!"POST".equals(exchange.getRequestMethod()) || headers.containsKey("Cookie")
                        || !"jobfit-discovery-v1".equals(headers.getFirst("X-JobFit-Client"))) {
                    exchange.sendResponseHeaders(403, -1);
                    return;
                }
                byte[] bytes = transform.apply(reply.toString()).getBytes(java.nio.charset.StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(statusCode, bytes.length);
                exchange.getResponseBody().write(bytes);
            }
        });
    }

    private MockHttpServletRequestBuilder ranked() {
        return get("/api/jobs").param("sort", "bm25f").param("q", "Java").param("source", "sample");
    }

    @Test void keepsFilteringResumeAndFavoritesInJavaAndPassesNoPersonalData() throws Exception {
        var session = newUser();
        mvc.perform(put("/api/favorites/24").session(session).with(csrf())).andExpect(status().isNoContent());
        mvc.perform(get("/api/jobs/options")).andExpect(jsonPath("$.bm25f").value(true));
        mvc.perform(ranked().session(session).param("city", "广州").param("category", "后端开发")
                        .param("unit", "MONTH").param("minSalary", "18000").param("size", "6"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.ranking.model").value("bm25f"))
                .andExpect(jsonPath("$.ranking.corpus").value(24))
                .andExpect(jsonPath("$.items[0].job.id").value(24))
                .andExpect(jsonPath("$.items[0].match.total").value(90))
                .andExpect(jsonPath("$.items[0].saved").value(true))
                .andExpect(jsonPath("$.items[0].relevance").value(2.75))
                .andExpect(jsonPath("$.items[0].evidence[0].token").value("java"))
                .andExpect(jsonPath("$.items[0].evidence[0].fields.职位").value(1))
                .andExpect(jsonPath("$.savedCount").value(1));
        assertEquals(1, calls.get());
        assertEquals(Set.of("q","page","size","documents","eligible","keepOrder"), names(request));
        assertFalse(request.get("keepOrder").asBoolean());
        assertEquals(24, request.get("documents").size());
        assertTrue(request.get("eligible").size() < 24);
        var seed = request.at("/documents/23");
        assertEquals(Set.of("id","title","company","skills","kind","duties","requirements"), names(seed));
        assertTrue(seed.get("requirements").asText().contains("Spring Boot"));
        assertFalse(seed.get("duties").asText().contains("Spring Boot"));
        mvc.perform(ranked()).andExpect(jsonPath("$.items[0].saved").value(false))
                .andExpect(jsonPath("$.savedCount").value(0));
    }

    private Set<String> names(JsonNode node) {
        var names = new ArrayList<String>();
        node.fieldNames().forEachRemaining(names::add);
        return Set.copyOf(names);
    }

    @Test void switchingDisplayOrderKeepsTheOriginalRetrievalMethod() throws Exception {
        for (String order : List.of("match", "newest", "salary", "relevance")) {
            mvc.perform(get("/api/jobs").param("retrieval", "bm25f").param("sort", order)
                            .param("q", "云帆 Java").param("source", "sample"))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.ranking.model").value("bm25f"))
                    .andExpect(jsonPath("$.items[0].relevance").value(2.75));
            assertEquals(!order.equals("relevance"), request.get("keepOrder").asBoolean());
            if (order.equals("newest")) assertEquals(24, request.at("/eligible/0").asInt());
        }
    }

    @Test void rejectsInvalidInputsBeforeCallingTheRanker() throws Exception {
        mvc.perform(get("/api/jobs").param("retrieval", "unknown")).andExpect(status().isBadRequest());
        mvc.perform(ranked().param("resumeId", "8")).andExpect(status().isUnauthorized());
        mvc.perform(ranked().param("saved", "true")).andExpect(status().isBadRequest());
        mvc.perform(ranked().param("minSalary", "9").param("maxSalary", "8")).andExpect(status().isBadRequest());
        mvc.perform(get("/api/jobs").param("sort", "bm25f")).andExpect(status().isBadRequest());
        mvc.perform(get("/api/jobs").param("sort", "bm25f").param("source", "custom").param("q", "Java"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(0));
        mvc.perform(get("/api/jobs").param("q", "云帆 Java").param("sort","relevance"))
                .andExpect(jsonPath("$.total").value(1)).andExpect(jsonPath("$.ranking").doesNotExist());
        assertEquals(0, calls.get());
    }

    @Test void malformedRepliesCannotChangeTheFilterOrInventEvidence() throws Exception {
        for (var values : List.of(
                List.of("\"model\":\"bm25f\"", "\"model\":\"bm25\""),
                List.of("\"page\":1", "\"page\":2"), List.of("\"id\":24", "\"id\":10000"),
                List.of("\"score\":2.75", "\"score\":4.25"),
                List.of("\"contribution\":2.75", "\"contribution\":-1"),
                List.of("\"token\":\"java\"", "\"token\":\"javascript\""))) {
            transform = s -> s.replace(values.get(0), values.get(1));
            mvc.perform(ranked()).andExpect(status().isServiceUnavailable());
        }
        transform = s -> {
            var reply = (com.fasterxml.jackson.databind.node.ObjectNode) parse(s);
            reply.put("total", 2).withArray("items").add(reply.get("items").get(0));
            return reply.toString();
        };
        mvc.perform(ranked()).andExpect(status().isServiceUnavailable());
        transform = s -> s;
        mvc.perform(ranked().param("city", "北京")).andExpect(status().isServiceUnavailable());
        statusCode = 503;
        mvc.perform(ranked()).andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.containsString("关键词搜索")));
        statusCode = 400;
        mvc.perform(ranked()).andExpect(status().isBadRequest());
    }

    private JsonNode parse(String value) {
        try { return json.readTree(value); }
        catch (IOException ex) { throw new IllegalStateException(ex); }
    }

    @Test void plainJarDoesNotCallAnyExternalEndpoint() {
        assertFalse(new DiscoveryRanker(json, "").enabled());
        for (String url : List.of("https://example.org", "http://ranker:8767/query", "http://127.0.0.1:99999")) {
            assertThrows(IllegalArgumentException.class, () -> new DiscoveryRanker(json, url));
        }
    }
}
