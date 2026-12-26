package com.jobfit.review;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * A single chosen alternative. No field accepts raw résumé, posting, employer or identity text.
 * The browser associates E1...En with the original sentences locally, never via an account lookup.
 */
record ReviewInput(String skill, String kind, List<Clue> clues) {
    private static final Set<String> KINDS = Set.of("mentioned", "required", "optional");
    static final Map<String, String> SIGNALS = Map.of(
            "practice", "个人操作", "team", "团队采用", "other", "他人负责", "mention", "仅提到",
            "negative", "明确否定", "plan", "计划或学习", "tag", "技能标签");
    static final Set<String> TOPICS = Set.of("未细分", "开发", "测试", "部署", "排查", "优化", "设计",
            "数据处理", "维护", "接口", "界面", "协作");
    static final ObjectMapper JSON = new ObjectMapper()
            .enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);

    record Clue(String signal, String topic) {}
    record Basis(String verdict, List<String> ids) {}

    ReviewInput {
        if (ReviewLibrary.lookup(skill) == null || !KINDS.contains(kind) || clues.size() > 7) throw invalid();
        clues = List.copyOf(clues);
        if (clues.stream().map(Clue::signal).distinct().count() != clues.size()) throw invalid();
        for (Clue clue : clues) {
            if (!SIGNALS.containsKey(clue.signal()) || !TOPICS.contains(clue.topic())) throw invalid();
            if (clue.signal().equals("tag") && !clue.topic().equals("未细分")) throw invalid();
        }
    }

    static ReviewInput parse(byte[] body) {
        if (body.length > 2048) throw invalid();
        try {
            JsonNode data = JSON.readTree(body);
            if (!data.isObject() || data.size() != 4 || !data.path("confirmed").isBoolean()
                    || !data.path("confirmed").booleanValue() || !data.path("clues").isArray()) throw invalid();
            var clues = new ArrayList<Clue>();
            for (var item : data.path("clues")) {
                if (!item.isObject() || item.size() != 2) throw invalid();
                clues.add(new Clue(text(item, "signal"), text(item, "topic")));
            }
            return new ReviewInput(text(data, "skill"), text(data, "kind"), clues);
        } catch (IOException e) {
            throw invalid();
        }
    }

    private static String text(JsonNode data, String name) {
        if (!data.path(name).isTextual()) throw invalid();
        return data.get(name).textValue();
    }

    private static IllegalArgumentException invalid() {
        return new IllegalArgumentException("请核对技能、要求和经历线索并确认发送");
    }

    // Select the same evidence as the local review, independently of the language model.
    Basis basis() {
        var signals = clues.stream().map(Clue::signal).toList();
        if (signals.contains("negative") && (signals.contains("practice") || signals.contains("tag"))) {
            return new Basis("conflict", List.of(id(signals.indexOf("negative")),
                    id(signals.indexOf(signals.contains("practice") ? "practice" : "tag"))));
        }
        for (String choice : List.of("practice", "negative", "other", "team", "plan", "mention", "tag")) {
            int index = signals.indexOf(choice);
            if (index >= 0) return new Basis(choice, List.of(id(index)));
        }
        return new Basis("missing", List.of());
    }

    static String id(int index) {
        return "E" + (index + 1);
    }
}
