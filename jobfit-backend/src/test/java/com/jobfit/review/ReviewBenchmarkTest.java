package com.jobfit.review;

import com.fasterxml.jackson.databind.JsonNode;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;

import static com.jobfit.review.ReviewInput.JSON;
import static org.junit.jupiter.api.Assertions.*;

/** Fixed synthetic inputs only. The runtime JAR does not contain this collector or the labels. */
class ReviewBenchmarkTest {
    private static final List<String> SETS = List.of("inputs", "labels", "documents", "document-labels",
            "mixed", "mixed-labels", "revisions", "revision-labels", "boundaries", "boundary-labels");
    private static final String CORPUS = "64491bad88f788baf17ec01c211b7fde92547d89ddd1af5189508c1151368d04";
    private static final String TRANSFER = "4f3be70fd5e638f9ac8925f7b3d178d86f7556e111790ebfe572272f09724fcc";

    private record Example(String id, ReviewInput input) {}
    // The point is an exact excerpt from a pinned, fictional job, checked by ReviewPrompt.
    // Do not collect the CV, response, generated tip, headers, API credentials or exception text.
    private record Decision(int job, String point, String status, List<Integer> refs,
                            String action, boolean local) {}
    private record Case(String id, ReviewModel.State state, int inputTokens, int outputTokens, long ms,
                        int omitted, List<Decision> items) {}

    private static List<Example> examples(boolean transfer) throws Exception {
        var digest = MessageDigest.getInstance("SHA-256");
        var result = new ArrayList<Example>();
        var ids = new HashSet<String>();
        for (String name : transfer ? List.of("transfer", "transfer-labels") : SETS) {
            String text;
            try (var file = ReviewBenchmarkTest.class.getResourceAsStream("/review/" + name + ".json")) {
                assertNotNull(file);
                text = new String(file.readAllBytes(), StandardCharsets.UTF_8).replace("\r\n", "\n");
            }
            digest.update(text.getBytes(StandardCharsets.UTF_8));
            digest.update((byte) 0);
            if (name.endsWith("labels")) continue;
            for (JsonNode row : JSON.readTree(text)) {
                String id = row.required("id").asText();
                if (name.equals("revisions")) {
                    for (String side : List.of("before", "after"))
                        result.add(new Example(id + "-" + side, input(row, side)));
                } else result.add(new Example(id, input(row, "resume")));
            }
        }
        assertEquals(transfer ? TRANSFER : CORPUS, HexFormat.of().formatHex(digest.digest()),
                "评测材料或预期已变化，核对后再更新版本");
        assertEquals(transfer ? 12 : 61, result.size());
        for (var example : result) assertTrue(ids.add(example.id()));
        return result;
    }

    private static ReviewInput input(JsonNode row, String key) {
        return new ReviewInput(row.required(key).textValue(), row.required("posting").textValue(),
                row.path("source").asText("description"));
    }

    private static Case checked(Example example, ReviewModel.Result result, long elapsed) {
        var advice = result.advice();
        var rows = advice == null ? List.<Decision>of() : advice.items().stream().map(item -> new Decision(
                item.target().number(), item.point(), item.status(),
                item.evidence().stream().map(ReviewInput.Span::number).toList(), item.action(),
                item.localEvidence())).toList();
        return new Case(example.id(), result.state(), result.inputTokens(), result.outputTokens(),
                elapsed, advice == null ? 0 : advice.omitted(), rows);
    }

    @Test void pinnedInputsAndOutputMinimization() throws Exception {
        var example = examples(false).getFirst();
        assertEquals("x01", examples(true).getFirst().id());
        var prompt = new ReviewPrompt(ReviewPrompt.Version.analysis6);
        var verified = prompt.verify(example.input(), """
            {"items":[{"job":1,"point":"Java","status":"direct","refs":[1],
             "action":"method","anchor":"预约接口"}]}
            """);
        var row = checked(example, new ReviewModel.Result(ReviewModel.State.OK, 11, 5, verified), 120);
        var serialized = JSON.writeValueAsString(row);
        assertFalse(serialized.contains("预约接口"));
        assertFalse(serialized.contains(verified.items().getFirst().tip()));
        assertTrue(serialized.contains("\"refs\":[1]"));
        assertEquals(0, checked(example, ReviewModel.Result.failed(ReviewModel.State.ACCESS), 1).items().size());
        for (var version : ReviewPrompt.Version.values()) {
            var p = new ReviewPrompt(version);
            System.out.printf("TEMPLATE %s %s%n", version, p.digest);
        }
    }

    @Test
    @EnabledIfEnvironmentVariable(named = "JOBFIT_BENCHMARK_VERSION", matches = "(?s).+")
    void collect() throws Exception {
        var version = ReviewPrompt.Version.valueOf(System.getenv("JOBFIT_BENCHMARK_VERSION"));
        var prompt = new ReviewPrompt(version);
        var model = ReviewModel.Model.PLUS;
        boolean transfer = switch (System.getenv().getOrDefault("JOBFIT_BENCHMARK_SET", "standard")) {
            case "standard" -> false;
            case "transfer" -> true;
            default -> throw new IllegalArgumentException("未登记的评测材料");
        };
        var corpus = examples(transfer);
        var client = new QwenClient(() -> System.getenv("DASHSCOPE_API_KEY"));
        var folder = Files.createDirectories(Path.of("target", "review-benchmark"));
        var output = folder.resolve((transfer ? "transfer-" : "") + version + "-" + UUID.randomUUID() + ".jsonl");
        var meta = JSON.createObjectNode().put("schema", 1).put("model", model.id)
                .put("version", version.name()).put("digest", prompt.digest).put("corpus", transfer ? TRANSFER : CORPUS)
                .put("started", Instant.now().toString());
        System.out.println("REPORT " + output.getFileName());
        try (var writer = Files.newBufferedWriter(output, StandardCharsets.UTF_8, StandardOpenOption.CREATE_NEW)) {
            writer.write(JSON.writeValueAsString(meta) + "\n");
            for (var example : corpus) {
                long start = System.nanoTime();
                var result = client.generate(example.input(), prompt, model);
                var record = checked(example, result, (System.nanoTime() - start) / 1_000_000);
                writer.write(JSON.writeValueAsString(record) + "\n");
                writer.flush();
                System.out.printf("EVAL %s %s %s %dms%n", version, example.id(), result.state(), record.ms());
                if (Set.of(ReviewModel.State.NO_KEY, ReviewModel.State.ACCESS, ReviewModel.State.CONNECTION,
                        ReviewModel.State.LIMIT, ReviewModel.State.UPSTREAM, ReviewModel.State.TIMEOUT)
                        .contains(result.state())) fail("评测中断 " + result.state());
            }
        }
    }
}
