package com.jobfit.review;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.List;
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
    private record Probe(int job, String status, List<Integer> required, List<Integer> forbidden) {
        boolean matches(ReviewPrompt.Item item) {
            var ids = item.evidence().stream().map(ReviewInput.Span::number).toList();
            return job == item.target().number() && status.equals(item.status())
                    && ids.containsAll(required) && java.util.Collections.disjoint(ids, forbidden);
        }
    }
    private record Label(String id, List<Probe> checks, List<Integer> skip) {
        boolean matches(ReviewPrompt.Advice advice) {
            return advice != null && checks.stream().allMatch(p -> advice.items().stream().anyMatch(p::matches))
                    && advice.items().stream().noneMatch(i -> skip.contains(i.target().number()));
        }
    }

    static <T> T fixture(String name, Class<T> type) throws Exception {
        try (var stream = ReviewModelTest.class.getResourceAsStream("/review/" + name + ".json")) {
            assertNotNull(stream);
            return JSON.readValue(stream, type);
        }
    }

    @Test void syntheticExpectationsAreSeparateAndReferToExistingSentences() throws Exception {
        var scenarios = fixture("inputs", Scenario[].class);
        var labels = fixture("labels", Label[].class);
        var seen = new HashSet<String>();
        assertEquals(28, scenarios.length);
        assertEquals(labels.length, scenarios.length);
        for (int i = 0; i < scenarios.length; i++) {
            var scenario = scenarios[i];
            assertTrue(seen.add(scenario.id()));
            var label = labels[i];
            var input = scenario.input();
            assertEquals(scenario.id(), label.id());
            assertFalse(label.checks().isEmpty());
            for (var probe : label.checks()) {
                assertTrue(probe.job() > 0 && probe.job() <= input.posting.size());
                assertFalse(label.skip().contains(probe.job()));
                assertEquals(probe.status().equals("missing"), probe.required().isEmpty());
                for (int n : probe.required()) {
                    assertTrue(n > 0 && n <= input.resume.size());
                    assertFalse(probe.forbidden().contains(n));
                }
            }
        }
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
    @EnabledIfEnvironmentVariable(named="JOBFIT_RUN_MODEL_EVAL", matches="smoke|dev|held|documents|revisions|mixed")
    void compareModelAgainstSyntheticExpectations() throws Exception {
        String mode = System.getenv("JOBFIT_RUN_MODEL_EVAL");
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
        boolean manual = "documents".equals(mode);
        var scenarios = fixture(manual ? "documents" : "inputs", Scenario[].class);
        var labels = fixture("labels", Label[].class);
        for (int i = 0; i < scenarios.length; i++) {
            var scenario = scenarios[i];
            if (mode.equals("held") != scenario.id().startsWith("h")) continue;
            if (mode.equals("smoke") && cases >= 2) break;
            long start = System.nanoTime();
            var result = client.generate(scenario.input(), prompt, model);
            long elapsed = (System.nanoTime() - start) / 1_000_000;
            cases++;
            boolean ok = !manual && labels[i].matches(result.advice());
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
        if (manual) matched = -1; // -1 indicates the longer cases require a qualitative review.
        System.out.printf("SUMMARY %s %s %s %d %d %d %d %d%n", mode, version, model, cases, accepted,
                matched, input, output);
    }
}
