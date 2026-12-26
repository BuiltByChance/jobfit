package com.jobfit.jobs;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.web.server.ResponseStatusException;

import static org.junit.jupiter.api.Assertions.*;

class BoardCatalogTest {
    @TempDir Path root;
    private final ObjectMapper json = new ObjectMapper().findAndRegisterModules();
    private final LocalDate today = LocalDate.now(JobBoard.ZONE);
    private final AtomicInteger probes = new AtomicInteger();
    private HttpServer server;
    private DiscoveryRanker ranker;
    private BoardCatalog catalog;
    private Path active, pending;
    private String old, next;
    private volatile int status = 200;
    private volatile boolean cancel;

    @BeforeEach void prepare() throws Exception {
        active = Files.createDirectories(root.resolve("state")).resolve("active");
        pending = Files.createDirectories(root.resolve("files")).resolve("candidate");
        old = write("1", today.minusDays(1), "A");
        next = write("2", today, "A");
        Files.writeString(active, old + "\n");
        Files.writeString(pending, old + " " + next + "\n");
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/bm25f", exchange -> {
            try (exchange) {
                var request = json.readTree(exchange.getRequestBody());
                probes.incrementAndGet();
                if (cancel) Files.deleteIfExists(pending);
                if (!next.equals(request.path("board").asText()) || request.has("documents")
                        || !catalog.current().version().equals(old)) {
                    exchange.sendResponseHeaders(409, -1);
                    return;
                }
                byte[] body = """
                    {"model":"bm25f","page":1,"size":1,"corpus":1,"candidates":1,"total":1,
                     "terms":["java"],"unknown":[],"items":[{"id":%d,"score":1,"evidence":[
                     {"token":"java","document_frequency":1,"idf":1,"fields":{"技能":1},
                      "adjusted_tf":1,"contribution":1}]}]}
                    """.formatted(request.path("eligible").get(0).asLong()).getBytes(java.nio.charset.StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(status, body.length);
                exchange.getResponseBody().write(body);
            }
        });
        server.start();
        ranker = new DiscoveryRanker(json, "http://127.0.0.1:" + server.getAddress().getPort());
        catalog = open();
    }

    @AfterEach void close() { if (server != null) server.stop(0); }

    private BoardCatalog open() throws IOException {
        return new BoardCatalog(json, ranker, "", root.toString());
    }

    private String write(String id, LocalDate date, String slug) throws IOException {
        var url = "https://example.org/jobs/" + slug;
        var file = root.resolve("temp");
        Files.writeString(file, """
                {"format":"jobfit-board-v1","batch":"%s","asOf":"%s","count":1}
                {"id":%d,"title":"Java %s","company":"示例","category":"后端","cities":["广州"],
                "jobType":"实习","education":"","requiredTags":["Java"],"dutyTags":[],
                "titleTags":[],"url":"%s","observed":"%s","deadline":null}
                """.replace(",\n", ",").formatted(id.repeat(20), date, JobBoard.key(url), id, url, date));
        var digest = new JobBoard(json, file.toString()).version();
        Files.move(file, root.resolve("files/" + digest + ".board.jsonl"));
        return digest;
    }

    @Test void warmsBeforeSwitchAndSurvivesRestartWithoutChangingOldReaders() throws Exception {
        var inFlight = catalog.current();
        assertTrue(catalog.refresh());
        assertFalse(catalog.refresh());
        assertEquals(1, probes.get());
        assertEquals("Java 1", inFlight.all().getFirst().title());
        assertEquals("Java 2", catalog.current().all().getFirst().title());
        assertEquals(next + " " + old, Files.readString(active).strip());
        assertEquals(next, open().current().version());
    }

    @Test void rankingFailureAndCancelledProposalCannotAdvancePointer() throws Exception {
        status = 503;
        assertThrows(ResponseStatusException.class, catalog::refresh);
        assertEquals(old, catalog.current().version());
        status = 200;
        cancel = true;
        assertFalse(catalog.refresh());
        assertFalse(catalog.refresh());
        assertEquals(old, open().current().version());
        assertEquals(2, probes.get());
    }

    @Test void schedulerStatusExposesOnlyPublicFieldsAndNeverBlocksTheCatalog() throws Exception {
        var report = root.resolve("files/status.json");
        assertEquals("unavailable", catalog.update().state());
        Files.writeString(report, """
                {"state":"failed","reason":"internal diagnostics","nextCheck":"2099-01-01T13:30:00+08:00",
                 "lastSuccess":"2026-12-27T09:00:00+08:00","sha256":"private"}
                """);
        assertEquals("failed", catalog.update().state());
        assertNotNull(catalog.update().lastSuccess());
        var value = json.writeValueAsString(catalog.update());
        assertFalse(value.contains("private") || value.contains("diagnostics"));
        Files.writeString(report, """
                {"state":"unchanged","nextCheck":"2001-01-01T13:30:00+08:00"}
                """);
        assertEquals("delayed", catalog.update().state());
        for (var invalid : List.of("broken", "x".repeat(9000), "{\"state\":\"internal\"}")) {
            Files.writeString(report, invalid);
            assertEquals("unavailable", catalog.update().state());
            assertEquals(old, catalog.current().version());
        }
    }

    @Test void rejectsUnknownPathsCorruptBytesOldSnapshotsAndLargeRemovalsBeforeProbe() throws Exception {
        Files.writeString(pending, next + " " + old);
        assertFalse(catalog.refresh());
        Files.writeString(pending, old + " ../other");
        assertThrows(IOException.class, catalog::refresh);
        for (var digest : List.of(write("3", today.minusDays(8), "A"),
                write("4", today, "B"), write("5", today.plusDays(1), "A"))) {
            Files.writeString(pending, old + " " + digest);
            assertThrows(IOException.class, catalog::refresh);
        }
        Files.writeString(pending, old + " " + next);
        Files.writeString(root.resolve("files/" + next + ".board.jsonl"), "{}\n");
        assertThrows(Exception.class, catalog::refresh);
        assertEquals(old, catalog.current().version());
        assertEquals(old, open().current().version());
        assertEquals(0, probes.get());
    }
}
