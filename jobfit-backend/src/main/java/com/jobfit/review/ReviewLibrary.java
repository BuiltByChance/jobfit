package com.jobfit.review;

import com.jobfit.profile.SkillDictionary;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/** Retrieve reference notes from the public skill dictionary, never from another applicant. */
final class ReviewLibrary {
    record Card(String id, List<String> skills, String title, String note, String detail) {}
    record Guide(String id, String title, String note, String detail) {}

    private static final Map<String, Guide> INDEX = index();
    private static final Map<String, String> LABELS = SkillDictionary.TERMS.stream().collect(Collectors
            .toUnmodifiableMap(t -> SkillDictionary.key(t.label()), SkillDictionary.Entry::label));
    private static final Pattern VOCABULARY = vocabulary();
    private static final Pattern INVENTORY = Pattern.compile(
            "(?iu)^(?:技能(?:清单)?|专业技能|技术栈|skills?)(?:\\h*:\\h*|\\h+)(.+?)[。.;!]?$");
    private static final Pattern AMBIGUOUS = Pattern.compile(
            "(?i)\\bgo\\s*-\\s*(?:to-market|live)|\\b(?:type|usb|objective)[ -]c\\b|"
            + "(?<![a-z0-9_])c(?=端|照|类驾照|证|级)");

    private ReviewLibrary() {}

    static Guide lookup(String skill) {
        return INDEX.get(skill);
    }

    private static Pattern vocabulary() {
        var words = SkillDictionary.TERMS.stream()
                .flatMap(t -> Stream.concat(Stream.of(t.label()), t.aliases().stream()))
                .distinct().sorted(Comparator.comparingInt(String::length).reversed())
                .map(word -> Pattern.quote(word).replace(" ", "\\E\\h+\\Q"))
                .collect(Collectors.joining("|"));
        var versioned = "java[1-9][0-9]?|python[23](?:\\.[0-9]{1,2}){0,2}|vue[23](?:\\.[0-9]{1,2}){0,2}"
                + "|c\\+\\+(?:98|03|11|14|17|20|23|26)";
        return Pattern.compile("(?i)(?<![a-z0-9_.])(?:" + versioned + "|" + words
                + ")(?![a-z0-9_#]|\\.[a-z]|\\+\\+)");
    }

    // Require an explicit heading and complete, known names. Never strip free text,
    // qualifiers or ownership from a mixed sentence to manufacture a skill list.
    static boolean onlySkillNames(String text) {
        var match = INVENTORY.matcher(Normalizer.normalize(text, Normalizer.Form.NFKC));
        if (!match.matches()) return false;
        for (String raw : match.group(1).split("[、,;/|]", -1)) {
            var term = raw.strip();
            if (!VOCABULARY.matcher(term).matches() || !LABELS.containsKey(SkillDictionary.key(term))) return false;
        }
        return true;
    }

    static Set<String> skills(String text) {
        var clean = AMBIGUOUS.matcher(Normalizer.normalize(text, Normalizer.Form.NFKC)).replaceAll(" ");
        var matcher = VOCABULARY.matcher(clean);
        var labels = new LinkedHashSet<String>();
        while (matcher.find()) {
            var label = LABELS.get(SkillDictionary.key(matcher.group()));
            if (label != null) labels.add(label);
        }
        return labels;
    }

    static List<Guide> retrieve(ReviewInput input) {
        return input.posting.stream().flatMap(p -> Stream.of(p.text().split("[，,]")))
                .filter(clause -> !ReviewChecks.exempt(clause, clause))
                .flatMap(clause -> skills(clause).stream())
                .map(ReviewLibrary::lookup).distinct().limit(6).toList();
    }

    static String read(String name) {
        try (var stream = ReviewLibrary.class.getResourceAsStream("/review/" + name)) {
            if (stream == null) throw new IllegalStateException("缺少建议资料");
            return new String(stream.readAllBytes(), StandardCharsets.UTF_8).replace("\r\n", "\n").strip();
        } catch (IOException e) {
            throw new IllegalStateException("无法读取建议资料");
        }
    }

    private static Map<String, Guide> index() {
        var result = new HashMap<String, Guide>();
        Set<String> known = SkillDictionary.TERMS.stream()
                .map(SkillDictionary.Entry::label).collect(Collectors.toSet());
        var ids = new HashSet<String>();
        try {
            for (Card card : ReviewInput.JSON.readValue(read("guides.json"), Card[].class)) {
                if (!ids.add(card.id()) || card.title().isBlank() || card.note().isBlank() || card.detail().isBlank()
                        || card.skills().isEmpty()) throw new IllegalStateException("资料内容不完整");
                var guide = new Guide(card.id(), card.title(), card.note(), card.detail());
                for (String skill : card.skills()) {
                    if (!known.contains(skill) || result.putIfAbsent(skill, guide) != null)
                        throw new IllegalStateException("建议资料与技能词表不一致");
                }
            }
            if (!known.equals(result.keySet())) throw new IllegalStateException("建议资料没有覆盖全部技能");
            return Map.copyOf(result);
        } catch (IOException e) {
            throw new IllegalStateException("建议资料格式错误");
        }
    }
}
