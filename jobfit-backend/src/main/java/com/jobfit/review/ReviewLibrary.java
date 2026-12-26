package com.jobfit.review;

import com.jobfit.profile.SkillDictionary;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

/** Exact retrieval avoids suggesting a related but unmentioned skill. No default catch-all guide. */
final class ReviewLibrary {
    record Angle(String focus, String exercise) {}
    record Card(String id, List<String> skills, String title, List<Angle> angles) {}
    record Guide(String id, String title, List<Angle> angles) {}

    private static final Map<String, Guide> INDEX = index();

    private ReviewLibrary() {}

    static Guide lookup(String skill) {
        return INDEX.get(skill);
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
        var ids = new java.util.HashSet<String>();
        try {
            for (Card card : ReviewInput.JSON.readValue(read("guides.json"), Card[].class)) {
                if (!ids.add(card.id()) || card.title().isBlank() || card.angles().size() < 2 ||
                        card.angles().stream().map(Angle::focus).distinct().count() != card.angles().size()) {
                    throw new IllegalStateException("建议资料编号或核对角度不正确");
                }
                var guide = new Guide(card.id(), card.title(), List.copyOf(card.angles()));
                for (String skill : card.skills()) {
                    if (!known.contains(skill) || result.putIfAbsent(skill, guide) != null) {
                        throw new IllegalStateException("建议资料与技能词表不一致");
                    }
                }
            }
            return Map.copyOf(result);
        } catch (IOException e) {
            throw new IllegalStateException("建议资料格式错误");
        }
    }
}
