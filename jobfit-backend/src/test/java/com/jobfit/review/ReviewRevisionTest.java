package com.jobfit.review;

import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;

import static com.jobfit.review.ReviewModelTest.fixture;
import static org.junit.jupiter.api.Assertions.*;

/** Controlled edits on synthetic material. Both calls get just the current text and posting. */
class ReviewRevisionTest {
    private record Pair(String id, String source, String posting, String before, String after) {
        ReviewInput input(boolean revised) {
            return new ReviewInput(revised ? after : before, posting, source);
        }
    }

    private record Label(String id, List<Check> checks) {}
    private record Check(int job, String skill, String before, List<Integer> oldRefs,
                         String after, List<Integer> newRefs) {
        void validate(ReviewInput input, boolean revised) {
            assertTrue(input.posting.get(job - 1).text().contains(skill));
            var status = revised ? after : before;
            var refs = revised ? newRefs : oldRefs;
            assertTrue(Set.of("direct", "related", "boundary", "missing").contains(status));
            assertEquals("missing".equals(status), refs.isEmpty());
            assertEquals(refs, refs.stream().distinct().sorted().toList());
            for (int ref : refs) assertTrue(input.resume.get(ref - 1).text().contains(skill));
        }

        ReviewPrompt.Item find(ReviewPrompt.Advice advice) {
            var rows = advice.items().stream().filter(item -> item.target().number() == job
                    && item.point().contains(skill)).toList();
            return rows.size() == 1 ? rows.getFirst() : null;
        }

        boolean matches(ReviewPrompt.Item left, ReviewPrompt.Item right) {
            // Require a one-to-one pair that the UI can actually show. Reordering
            // the CV moves sentence numbers but must not change the evidence.
            return left != null && right != null && left.point().equals(right.point())
                    && left.status().equals(before) && right.status().equals(after)
                    && references(left).equals(oldRefs) && references(right).equals(newRefs);
        }
    }

    private static List<Integer> references(ReviewPrompt.Item item) {
        return item.evidence().stream().map(ReviewInput.Span::number).toList();
    }

    private static String describe(ReviewPrompt.Item item) {
        if (item == null) return "missing-or-ambiguous-row";
        return item.status() + references(item) + (item.localEvidence() ? "(dictionary)" : "")
                + " pointLength=" + item.point().length();
    }

    private static void validate(Pair[] pairs, Label[] labels) {
        assertEquals(4, pairs.length);
        assertEquals(pairs.length, labels.length);
        var ids = new HashSet<String>();
        int count = 0;
        for (int i = 0; i < pairs.length; i++) {
            var pair = pairs[i];
            var label = labels[i];
            assertTrue(ids.add(pair.id()));
            assertEquals(pair.id(), label.id());
            assertNotEquals(pair.before(), pair.after());
            var marks = new HashSet<String>();
            assertFalse(label.checks().isEmpty());
            for (var check : label.checks()) {
                assertTrue(marks.add(check.job() + "/" + check.skill()));
                check.validate(pair.input(false), false);
                check.validate(pair.input(true), true);
                count++;
            }
        }
        assertEquals(13, count);
    }

    @Test void bothVersionsHaveSeparateLabelsAndValidCitations() throws Exception {
        var pairs = fixture("revisions", Pair[].class);
        validate(pairs, fixture("revision-labels", Label[].class));
        var reorder = java.util.Arrays.stream(pairs).filter(p -> p.id().equals("reorder")).findFirst().orElseThrow();
        assertEquals(reorder.before().lines().sorted().toList(), reorder.after().lines().sorted().toList());
    }

    @Test void requireExactEvidenceAndComparablePointsEvenWhenTheStatusIsUnchanged() {
        var check = new Check(1, "Vue", "direct", List.of(1), "direct", List.of(2));
        var original = example("Vue", "direct", 1);
        var moved = example("Vue", "direct", 2);
        assertTrue(check.matches(original, moved));
        assertFalse(check.matches(original, original));
        assertFalse(check.matches(original, example("Vue 页面", "direct", 2)));
        assertFalse(check.matches(original, example("Vue", "related", 2)));
        assertFalse(check.matches(original, null));
        assertNull(check.find(new ReviewPrompt.Advice(List.of(original, moved), 0)));
        assertNull(check.find(new ReviewPrompt.Advice(List.of(), 0)));
    }

    private static ReviewPrompt.Item example(String point, String status, int ref) {
        return new ReviewPrompt.Item(new ReviewInput.Span(1, 0, 6), point, status,
                List.of(new ReviewInput.Span(ref, 0, 8)), "method", "", false);
    }

    // Called only through the opt-in model test. Never emit resume or posting content.
    static void evaluate(ReviewModel client, ReviewPrompt prompt, ReviewModel.Model model) throws Exception {
        var pairs = fixture("revisions", Pair[].class);
        var labels = fixture("revision-labels", Label[].class);
        validate(pairs, labels);
        int good = 0, matched = 0, input = 0, output = 0, total = 0;
        for (int i = 0; i < pairs.length; i++) {
            var pair = pairs[i];
            var checks = labels[i].checks();
            var first = client.generate(pair.input(false), prompt, model);
            assertEquals(ReviewModel.State.OK, first.state(), pair.id() + " before");
            var next = client.generate(pair.input(true), prompt, model);
            assertEquals(ReviewModel.State.OK, next.state(), pair.id() + " after");
            input += first.inputTokens() + next.inputTokens();
            output += first.outputTokens() + next.outputTokens();
            int passed = 0;
            for (var check : checks) {
                var left = check.find(first.advice());
                var right = check.find(next.advice());
                boolean ok = check.matches(left, right);
                if (ok) passed++;
                boolean paired = left != null && right != null && left.point().equals(right.point());
                System.out.printf("REVISION %s J%d %s %s -> %s paired=%s %s%n", pair.id(), check.job(),
                        check.skill(), describe(left), describe(right), paired, ok ? "MATCH" : "CHECK");
            }
            boolean complete = first.advice().items().size() == checks.size()
                    && next.advice().items().size() == checks.size()
                    && first.advice().omitted() == 0 && next.advice().omitted() == 0;
            if (complete && passed == checks.size()) good++;
            matched += passed;
            total += checks.size();
            System.out.printf("PAIR %s %d/%d rows=%d/%d omitted=%d/%d complete=%s%n",
                    pair.id(), passed, checks.size(), first.advice().items().size(), next.advice().items().size(),
                    first.advice().omitted(), next.advice().omitted(), complete);
        }
        System.out.printf("REVISIONS %s %s pairs=%d/%d checks=%d/%d input=%d output=%d%n",
                prompt.version, model.id, good, pairs.length, matched, total, input, output);
        assertEquals(pairs.length, good, "核对上面的 CHECK 项、引用变化或遗漏，不能把不完整的结果算作通过");
    }
}
