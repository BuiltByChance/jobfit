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
    private record Scenario(String id, String skill, String kind, List<ReviewInput.Clue> clues) {
        ReviewInput input() { return new ReviewInput(skill, kind, clues); }
    }
    private record Label(String id, String verdict, List<String> ids) {}

    private <T> T fixture(String name, Class<T> type) throws Exception {
        try (var stream = getClass().getResourceAsStream("/review/" + name + ".json")) {
            assertNotNull(stream);
            return JSON.readValue(stream, type);
        }
    }

    @Test void matchesIndependentLabelsOnAllSyntheticCases() throws Exception {
        var scenarios = fixture("inputs", Scenario[].class);
        var labels = fixture("labels", Label[].class);
        var seen = new HashSet<String>();
        assertEquals(28, scenarios.length);
        assertEquals(labels.length, scenarios.length);
        for (int i = 0; i < scenarios.length; i++) {
            var scenario = scenarios[i];
            assertTrue(seen.add(scenario.id()));
            var label = labels[i];
            var basis = scenario.input().basis();
            assertEquals(scenario.id(), label.id());
            assertEquals(label.verdict(), basis.verdict(), label.id());
            assertEquals(label.ids().size(), basis.ids().size(), label.id());
            assertTrue(label.ids().containsAll(basis.ids()), label.id());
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
                new ReviewPrompt(ReviewPrompt.Version.v2), ReviewModel.Model.FLASH).state());
    }

    @Test void hidesUpstreamMessagesRejectsTruncationAndCountsUsage() throws Exception {
        var example = fixture("inputs", Scenario[].class)[0].input();
        var prompt = new ReviewPrompt(ReviewPrompt.Version.v2);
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
                {"verdict":"team","evidence":["E1"],"guide":"cache","focus":"缓存",
                 "question":"如果你有参与，如何验证缓存更新前后的读值？"}
                """);
        var ok = QwenClient.evaluate(200, JSON.writeValueAsBytes(body), example, prompt);
        assertEquals(State.OK, ok.state());
        assertEquals(40, ok.outputTokens());
        assertEquals("缓存", ok.advice().focus());
    }

    // Explicit, billable evaluation. Never enabled in the ordinary test suite, regardless of installed keys.
    @Test
    @EnabledIfEnvironmentVariable(named = "JOBFIT_RUN_MODEL_EVAL", matches = "compare|coach|scenario|record|holdout")
    void runSyntheticEvaluation() throws Exception {
        var key = System.getenv("DASHSCOPE_API_KEY");
        assertTrue(key != null && !key.isBlank(), "需要本机百炼密钥");
        var client = new QwenClient(() -> key.strip());
        String mode = System.getenv("JOBFIT_RUN_MODEL_EVAL");
        boolean compare = mode.equals("compare");
        boolean holdout = mode.equals("holdout");
        var scenarios = fixture("inputs", Scenario[].class);
        var versions = compare ? List.of(ReviewPrompt.Version.v1, ReviewPrompt.Version.v2) :
                List.of(switch (mode) {
                    case "coach" -> ReviewPrompt.Version.v3;
                    case "scenario" -> ReviewPrompt.Version.v4;
                    default -> ReviewPrompt.Version.v5;
                });
        var models = !holdout ? List.of(ReviewModel.Model.values()) :
                List.of(ReviewModel.Model.valueOf(System.getenv("JOBFIT_EVAL_MODEL")));
        for (var version : versions) {
            var prompt = new ReviewPrompt(version);
            System.out.println("PROMPT " + version + " " + prompt.digest);
            for (var scenario : scenarios) {
                if (!scenario.id().startsWith(holdout ? "h" : "t")) continue;
                for (var model : models) {
                    if (!compare && scenario.input().basis().verdict().equals("conflict")) {
                        System.out.printf("LOCAL %s %s %s CONFLICT%n", version, model.id, scenario.id());
                        continue;
                    }
                    long start = System.nanoTime();
                    var result = client.generate(scenario.input(), prompt, model);
                    long elapsed = (System.nanoTime() - start) / 1_000_000;
                    System.out.printf("EVAL %s %s %s %s %d %d %d%n", version, model.id, scenario.id(),
                            result.state(), result.inputTokens(), result.outputTokens(), elapsed);
                    if (result.advice() != null && "true".equals(System.getenv("JOBFIT_EVAL_QUESTIONS"))) {
                        var advice = result.advice();
                        System.out.printf("ACCEPTED %s %s %s %s%n", version, model, scenario.id(),
                                advice.scene() + advice.question() + advice.check());
                    }
                    if (List.of(State.NO_KEY, State.ACCESS, State.CONNECTION, State.LIMIT, State.UPSTREAM,
                            State.TIMEOUT).contains(result.state())) fail("模型评测暂停 " + result.state());
                }
            }
        }
    }
}
