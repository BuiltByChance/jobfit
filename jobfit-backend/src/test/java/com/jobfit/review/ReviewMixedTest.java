package com.jobfit.review;

import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;

import static com.jobfit.review.ReviewModelTest.fixture;
import static org.junit.jupiter.api.Assertions.*;

/** One source sentence can describe tasks with completely different evidence. */
class ReviewMixedTest {
    private record Example(String id, String resume, String posting) {
        ReviewInput input() { return new ReviewInput(resume, posting, "description"); }
    }
    private record Check(String clause, String status, List<Integer> refs) {
        boolean matches(ReviewPrompt.Item item) {
            return item.target().number() == 1 && (clause.equals(item.point()) || (clause + "。").equals(item.point()))
                    && status.equals(item.status()) && refs.equals(numbers(item));
        }
    }
    private record Label(String id, List<Check> checks) {
        int matched(List<ReviewPrompt.Item> items) {
            return (int) checks.stream().filter(check -> items.stream().filter(check::matches).count() == 1).count();
        }

        boolean complete(List<ReviewPrompt.Item> items) {
            return items.size() == checks.size() && matched(items) == checks.size();
        }
    }

    private static List<Integer> numbers(ReviewPrompt.Item item) {
        return item.evidence().stream().map(ReviewInput.Span::number).toList();
    }

    private static void validate(Example[] examples, Label[] labels) {
        assertEquals(9, examples.length);
        assertEquals(examples.length, labels.length);
        var ids = new HashSet<String>();
        int total = 0;
        for (int i = 0; i < examples.length; i++) {
            var example = examples[i];
            var input = example.input();
            var label = labels[i];
            assertEquals(1, input.posting.size());
            assertTrue(ids.add(example.id()));
            assertEquals(example.id(), label.id());
            assertFalse(label.checks().isEmpty());
            var parts = new HashSet<String>();
            for (var check : label.checks()) {
                assertTrue(parts.add(check.clause()));
                assertFalse(check.clause().isBlank());
                assertTrue(input.posting.get(0).text().contains(check.clause()));
                assertTrue(Set.of("direct", "boundary", "missing").contains(check.status()));
                assertEquals(check.status().equals("missing"), check.refs().isEmpty());
                for (int ref : check.refs()) assertTrue(ref > 0 && ref <= input.resume.size());
                total++;
            }
        }
        assertEquals(15, total);
    }

    @Test void mixedAndUnsplitExpectationsUseSeparateValidLabels() throws Exception {
        validate(fixture("mixed", Example[].class), fixture("mixed-labels", Label[].class));
    }

    @Test void requireEachCompleteClauseOnceWithItsOwnEvidence() {
        var label = new Label("example", List.of(new Check("实现接口", "direct", List.of(1)),
                new Check("有部署经验优先", "boundary", List.of(2))));
        var implementation = example("实现接口", "direct", 1);
        var deployment = example("有部署经验优先。", "boundary", 2);
        assertTrue(label.complete(List.of(deployment, implementation)));
        assertFalse(label.complete(List.of(example("实现接口，有部署经验优先。", "boundary", 2))));
        assertFalse(label.complete(List.of(implementation, implementation)));
        assertFalse(label.complete(List.of(implementation, deployment, implementation)));
        assertFalse(label.complete(List.of(implementation, example("有部署经验", "boundary", 2))));
        assertFalse(label.complete(List.of(implementation, example("有部署经验优先", "boundary", 1))));
        assertFalse(label.complete(List.of(implementation, example("有部署经验优先", "direct", 2))));
    }

    private static ReviewPrompt.Item example(String point, String status, int ref) {
        return new ReviewPrompt.Item(new ReviewInput.Span(1, 0, 14), point, status,
                List.of(new ReviewInput.Span(ref, 0, 8)), "method", "", false);
    }

    // Fixed synthetic inputs only. Report locations and statuses, never the input or generated text.
    static void evaluate(ReviewModel client, ReviewPrompt prompt, ReviewModel.Model model) throws Exception {
        var examples = fixture("mixed", Example[].class);
        var labels = fixture("mixed-labels", Label[].class);
        validate(examples, labels);
        int complete = 0, matched = 0, total = 0, input = 0, output = 0;
        for (int i = 0; i < examples.length; i++) {
            var example = examples[i];
            var label = labels[i];
            var result = client.generate(example.input(), prompt, model);
            switch (result.state()) {
                case OK, FORMAT, CITATION, UNSAFE, EMPTY -> { }
                default -> fail(example.id() + " " + result.state());
            }
            List<ReviewPrompt.Item> items = result.advice() == null ? List.of() : result.advice().items();
            input += result.inputTokens();
            output += result.outputTokens();
            int passed = label.matched(items);
            matched += passed;
            total += label.checks().size();
            int omitted = result.advice() == null ? 0 : result.advice().omitted();
            boolean ok = omitted == 0 && label.complete(items);
            if (ok) complete++;
            System.out.printf("MIX %s %s %d/%d omitted=%d %s%n", example.id(), result.state(), passed,
                    label.checks().size(), omitted, ok ? "MATCH" : "CHECK");
            for (var item : items) {
                int start = example.posting().indexOf(item.point());
                System.out.printf("SPAN J%d [%d,%d) %s %s%n", item.target().number(), start,
                        start + item.point().length(), item.status(), numbers(item));
            }
        }
        System.out.printf("MIXED %s %s complete=%d/%d clauses=%d/%d input=%d output=%d%n",
                prompt.version, model.id, complete, examples.length, matched, total, input, output);
        assertEquals(examples.length, complete, "Inspect clause-level mismatches");
    }
}
