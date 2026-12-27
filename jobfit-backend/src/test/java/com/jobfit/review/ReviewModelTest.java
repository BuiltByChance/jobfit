package com.jobfit.review;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.io.TempDir;

import static com.jobfit.review.ReviewInput.JSON;
import static com.jobfit.review.ReviewModel.State;
import static org.junit.jupiter.api.Assertions.*;

class ReviewModelTest {
    private record Scenario(String id, String resume, String posting, String source) {
        ReviewInput input() { return new ReviewInput(resume, posting, source); }
    }
    private record Probe(int job, String point, String status, List<Integer> required, List<Integer> forbidden) {
        boolean matches(ReviewPrompt.Item item) {
            var ids = item.evidence().stream().map(ReviewInput.Span::number).toList();
            return job == item.target().number() && status.equals(item.status())
                    && (point == null || point.equals(item.point()))
                    && ids.containsAll(required) && java.util.Collections.disjoint(ids, forbidden);
        }
    }
    private record Label(String id, List<Probe> checks, List<Integer> skip) {
        List<String> mismatches(ReviewPrompt.Advice advice) {
            if (advice == null) return List.of(id + "/no-result");
            var failures = new ArrayList<String>();
            for (int i = 0; i < checks.size(); i++) {
                var probe = checks.get(i);
                if (advice.items().stream().noneMatch(probe::matches))
                    failures.add(id + "/J" + probe.job() + "#" + (i + 1));
            }
            for (int n : skip) {
                if (advice.items().stream().anyMatch(item -> item.target().number() == n))
                    failures.add(id + "/unexpected-J" + n);
            }
            return failures;
        }
    }

    private static String evaluationMode(String value) {
        if (!List.of("smoke", "dev", "held", "documents", "revisions", "mixed").contains(value))
            throw new IllegalArgumentException("JOBFIT_RUN_MODEL_EVAL 请指定 smoke、dev、held、documents、revisions 或 mixed");
        return value;
    }

    private static boolean strictSetting(String value) {
        if (value == null || "false".equalsIgnoreCase(value)) return false;
        if ("true".equalsIgnoreCase(value)) return true;
        throw new IllegalArgumentException("JOBFIT_EVAL_STRICT 只接受 true 或 false");
    }

    private static void enforce(boolean strict, List<String> failures) {
        if (strict && !failures.isEmpty())
            fail("模型复验未通过，请对照样本编号、岗位原句与标签中的检查序号 " + String.join(", ", failures));
    }

    static <T> T fixture(String name, Class<T> type) throws Exception {
        try (var stream = ReviewModelTest.class.getResourceAsStream("/review/" + name + ".json")) {
            assertNotNull(stream);
            return JSON.readValue(stream, type);
        }
    }

    @Test void syntheticExpectationsAreSeparateAndReferToExistingSentences() throws Exception {
        validate(fixture("inputs", Scenario[].class), fixture("labels", Label[].class), 28, 34);
        validate(fixture("documents", Scenario[].class), fixture("document-labels", Label[].class), 4, 19);
    }

    // Only the post-validation fields checked by Label are retained. These are
    // historical decisions on synthetic inputs, never raw responses or user data.
    private record Archive(String model, List<History> cases) {}
    private record History(String id, String inputDigest, Capture before, Capture after) {}
    private record Capture(String prompt, String promptDigest, List<Decision> items) {
        ReviewPrompt.Advice restore(ReviewInput input) {
            assertTrue(promptDigest.matches("[0-9a-f]{64}"));
            assertFalse(items.isEmpty());
            assertTrue(items.size() <= ReviewPrompt.Version.valueOf(prompt).itemLimit());
            return new ReviewPrompt.Advice(items.stream().map(row -> row.restore(input)).toList(), 0);
        }
    }
    private record Decision(int job, String point, String status, List<Integer> refs) {
        ReviewPrompt.Item restore(ReviewInput input) {
            var target = input.posting.get(job - 1);
            assertTrue(!point.isBlank() && target.text().contains(point));
            assertTrue(Set.of("direct", "related", "boundary", "missing").contains(status));
            assertEquals("missing".equals(status), refs.isEmpty());
            var evidence = refs.stream().map(n -> input.resume.get(n - 1).span()).toList();
            return new ReviewPrompt.Item(target.span(), point, status, evidence, "", "", false);
        }
    }

    @Test void replayRecordedDecisions() throws Exception {
        var archive = fixture("recorded-decisions", Archive.class);
        assertEquals("qwen3.7-plus-2026-05-26", archive.model());
        var expected = Map.of(
                "d01", List.of("d01/J5#2", "d01/J5#3", "d01/J6#4", "d01/J6#5"),
                "d02", List.of("d02/J5#6"), "h08", List.of("h08/J1#1"), "t05", List.of("t05/J1#1"));
        var seen = new HashSet<String>();
        for (var history : archive.cases()) {
            var id = history.id();
            assertTrue(seen.add(id));
            boolean document = id.startsWith("d");
            var scenario = Arrays.stream(fixture(document ? "documents" : "inputs", Scenario[].class))
                    .filter(s -> id.equals(s.id())).findFirst().orElseThrow();
            var label = Arrays.stream(fixture(document ? "document-labels" : "labels", Label[].class))
                    .filter(l -> id.equals(l.id())).findFirst().orElseThrow();
            // Refuse to score a recording against an edited document under the same ID.
            var source = String.join("\0", scenario.source(), scenario.resume(), scenario.posting());
            var hash = MessageDigest.getInstance("SHA-256").digest(source.getBytes(StandardCharsets.UTF_8));
            assertEquals(history.inputDigest(), HexFormat.of().formatHex(hash), id);
            var input = scenario.input();
            var before = label.mismatches(history.before().restore(input));
            var after = label.mismatches(history.after().restore(input));
            assertEquals(expected.get(id), before, id);
            assertEquals(List.of(), after, id);
            System.out.printf("REPLAY %s before=%s after=%s%n", id, before, after);
        }
        assertEquals(expected.keySet(), seen);
    }

    private static void validate(Scenario[] scenarios, Label[] labels, int cases, int expectedChecks) {
        var seen = new HashSet<String>();
        assertEquals(cases, scenarios.length);
        assertEquals(labels.length, scenarios.length);
        int count = 0;
        for (int i = 0; i < scenarios.length; i++) {
            var scenario = scenarios[i];
            assertTrue(seen.add(scenario.id()));
            var label = labels[i];
            var input = scenario.input();
            assertEquals(scenario.id(), label.id());
            assertFalse(label.checks().isEmpty());
            var points = new HashSet<String>();
            for (int n : label.skip()) assertTrue(n > 0 && n <= input.posting.size());
            for (var probe : label.checks()) {
                count++;
                assertTrue(probe.job() > 0 && probe.job() <= input.posting.size());
                assertTrue(points.add(probe.job() + "/" + probe.point()));
                if (probe.point() != null) {
                    assertFalse(probe.point().isBlank());
                    assertTrue(input.posting.get(probe.job() - 1).text().contains(probe.point()));
                }
                assertTrue(List.of("direct", "related", "boundary", "missing").contains(probe.status()));
                assertFalse(label.skip().contains(probe.job()));
                assertEquals(probe.status().equals("missing"), probe.required().isEmpty());
                for (int n : probe.forbidden()) assertTrue(n > 0 && n <= input.resume.size());
                for (int n : probe.required()) {
                    assertTrue(n > 0 && n <= input.resume.size());
                    assertFalse(probe.forbidden().contains(n));
                }
            }
        }
        assertEquals(expectedChecks, count);
    }

    @Test void strictModeRejectsRegressionsWithoutPrintingTheInputOrTip() {
        assertEquals("documents", evaluationMode("documents"));
        assertThrows(IllegalArgumentException.class, () -> evaluationMode("documnets"));
        assertFalse(strictSetting(null));
        assertFalse(strictSetting("false"));
        assertTrue(strictSetting("TRUE"));
        assertThrows(IllegalArgumentException.class, () -> strictSetting("treu"));
        var query = new Label("demo", List.of(
                new Probe(1, "表设计", "direct", List.of(1), List.of(2)),
                new Probe(1, "调优优先", "boundary", List.of(2), List.of(1))), List.of(2));
        var primary = example(1, "表设计", "direct", 1);
        var bonus = example(1, "调优优先", "boundary", 2);
        var good = new ReviewPrompt.Advice(List.of(primary, bonus), 0);
        assertTrue(query.mismatches(good).isEmpty());
        assertDoesNotThrow(() -> enforce(true, query.mismatches(good)));
        var failed = query.mismatches(new ReviewPrompt.Advice(List.of(primary,
                example(1, "调优", "boundary", 2), example(2, "无需其他技术", "direct", 1)), 0));
        assertEquals(List.of("demo/J1#2", "demo/unexpected-J2"), failed);
        assertDoesNotThrow(() -> enforce(false, failed));
        var error = assertThrows(AssertionError.class, () -> enforce(true, failed));
        assertTrue(error.getMessage().contains("demo/J1#2"));
        assertFalse(error.getMessage().contains("调优"));
        assertFalse(error.getMessage().contains("example-tip"));
        assertEquals(List.of("demo/no-result"), query.mismatches(null));
        assertEquals(List.of("demo/J1#2"), query.mismatches(new ReviewPrompt.Advice(
                List.of(primary, example(1, "调优优先", "boundary", 1)), 0)));
    }

    private static ReviewPrompt.Item example(int job, String point, String status, int ref) {
        return new ReviewPrompt.Item(new ReviewInput.Span(job, 0, 12), point, status,
                List.of(new ReviewInput.Span(ref, 0, 8)), "method", "example-tip", false);
    }

    @Test void acceptsOnlyAnExplicitReadableSecretFile(@TempDir Path temp) throws Exception {
        var file = temp.resolve("test_token");
        assertTrue(QwenClient.readSecret(null).isEmpty());
        assertTrue(QwenClient.readSecret("relative").isEmpty());
        assertTrue(QwenClient.readSecret(temp.toString()).isEmpty());
        assertTrue(QwenClient.readSecret(file.toString()).isEmpty());
        for (String invalid : List.of(" ", "x", "line one\nline two", "a".repeat(600))) {
            Files.writeString(file, invalid);
            assertTrue(QwenClient.readSecret(file.toString()).isEmpty());
        }
        Files.writeString(file, "fictional-test-value\n");
        assertEquals("fictional-test-value", QwenClient.readSecret(file.toString()));
        var model = new QwenClient(() -> "");
        var scenario = fixture("inputs", Scenario[].class)[0];
        assertEquals(State.NO_KEY, model.generate(scenario.input(),
                new ReviewPrompt(ReviewPrompt.Version.analysis3), ReviewModel.Model.FLASH).state());
    }

    @Test void hidesUpstreamMessagesRejectsTruncationAndCountsUsage() throws Exception {
        var example = fixture("inputs", Scenario[].class)[0].input();
        var prompt = new ReviewPrompt(ReviewPrompt.Version.analysis3);
        byte[] privateBody = "do-not-return".getBytes(StandardCharsets.UTF_8);
        for (int status : List.of(200, 302, 400, 401, 403, 429, 500)) {
            var r = QwenClient.evaluate(status, privateBody, example, prompt);
            assertNotEquals(State.OK, r.state());
            assertNull(r.advice());
            assertFalse(r.toString().contains("do-not-return"));
        }
        var body = JSON.createObjectNode();
        body.putObject("usage").put("prompt_tokens", 123).put("completion_tokens", 40);
        var item = body.putArray("choices").addObject().put("finish_reason", "length");
        var msg = item.putObject("message").put("content", "{}");
        var clipped = QwenClient.evaluate(200, JSON.writeValueAsBytes(body), example, prompt);
        assertEquals(State.RESPONSE, clipped.state());
        assertEquals(123, clipped.inputTokens());
        item.put("finish_reason", "stop");
        assertEquals(State.FORMAT, QwenClient.evaluate(200, JSON.writeValueAsBytes(body), example, prompt).state());
        msg.put("content", """
            {"items":[{"job":1,"point":"Java","status":"direct","refs":[1,3],
             "action":"join","anchor":"预约接口"}]}
            """);
        var checked = QwenClient.evaluate(200, JSON.writeValueAsBytes(body), example, prompt);
        assertEquals(State.OK, checked.state());
        assertEquals(40, checked.outputTokens());
    }

    // Paid calls are explicit, restricted to the fixed synthetic fixtures and never part of normal CI.
    @Test
    @EnabledIfEnvironmentVariable(named="JOBFIT_RUN_MODEL_EVAL", matches="(?s).+")
    void compareModelAgainstSyntheticExpectations() throws Exception {
        String mode = evaluationMode(System.getenv("JOBFIT_RUN_MODEL_EVAL"));
        boolean strict = strictSetting(System.getenv("JOBFIT_EVAL_STRICT"));
        var version = ReviewPrompt.Version.valueOf(System.getenv("JOBFIT_EVAL_PROMPT"));
        var model = ReviewModel.Model.valueOf(System.getenv("JOBFIT_EVAL_MODEL"));
        var prompt = new ReviewPrompt(version);
        var client = new QwenClient(() -> System.getenv("DASHSCOPE_API_KEY"));
        int cases = 0, matched = 0, accepted = 0, input = 0, output = 0;
        System.out.printf("PROMPT %s %s %s%n", version, model, prompt.digest);
        if ("mixed".equals(mode)) {
            ReviewMixedTest.evaluate(client, prompt, model);
            return;
        }
        if ("revisions".equals(mode)) {
            ReviewRevisionTest.evaluate(client, prompt, model);
            return;
        }
        boolean documents = "documents".equals(mode);
        boolean manual = documents && !strict;
        var scenarios = fixture(documents ? "documents" : "inputs", Scenario[].class);
        var labels = fixture(documents ? "document-labels" : "labels", Label[].class);
        if (!manual) validate(scenarios, labels, documents ? 4 : 28, documents ? 19 : 34);
        var failures = new ArrayList<String>();
        for (int i = 0; i < scenarios.length; i++) {
            var scenario = scenarios[i];
            if (mode.equals("held") != scenario.id().startsWith("h")) continue;
            if (mode.equals("smoke") && cases >= 2) break;
            long start = System.nanoTime();
            var result = client.generate(scenario.input(), prompt, model);
            long elapsed = (System.nanoTime() - start) / 1_000_000;
            cases++;
            var issues = manual ? List.<String>of() : labels[i].mismatches(result.advice());
            failures.addAll(issues);
            boolean ok = !manual && issues.isEmpty();
            if (ok) matched++;
            if (result.advice() != null) accepted++;
            input += result.inputTokens();
            output += result.outputTokens();
            System.out.printf("EVAL %s %s %s %s %d %d %d %s%n", version, model.id, scenario.id(),
                    result.state(), result.inputTokens(), result.outputTokens(), elapsed, manual ? "READ" : ok ? "MATCH" : "CHECK");
            if (result.advice() != null && "true".equals(System.getenv("JOBFIT_EVAL_DETAILS"))) {
                for (var row : result.advice().items()) {
                    if (row.localEvidence()) System.out.printf("DICTIONARY %s J%d%n", scenario.id(), row.target().number());
                    System.out.printf("ITEM %s J%d %s %s %s %s%n", scenario.id(), row.target().number(),
                            row.status(), row.evidence().stream().map(ReviewInput.Span::number).toList(),
                            row.point(), row.tip());
                }
                if (result.advice().omitted() > 0) System.out.printf("OMITTED %s %d%n", scenario.id(), result.advice().omitted());
            }
            if (List.of(State.NO_KEY, State.ACCESS, State.CONNECTION, State.LIMIT, State.UPSTREAM,
                    State.TIMEOUT).contains(result.state())) fail("模型评测暂停 " + result.state());
        }
        assertEquals(switch (mode) { case "smoke" -> 2; case "dev" -> 16; case "documents" -> 4; default -> 12; }, cases);
        if (manual) matched = -1; // Document runs without strict checks only collect examples for reading.
        System.out.printf("SUMMARY %s %s %s %d %d %d %d %d%n", mode, version, model, cases, accepted,
                matched, input, output);
        enforce(strict, failures);
    }
}
