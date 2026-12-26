package com.jobfit.jobs;

import com.jobfit.profile.SkillText;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/** AND across terms, OR across fields. Search evidence never changes a resume score. */
final class KeywordSearch {
    private static final Pattern SEPARATOR = Pattern.compile(
            "校园招聘|应届生?|校招|实习生?|前后端|前端|后端|全栈|开发|测试|算法|运维|工程师|数据分析|研发");
    private static final Set<String> TYPE = Set.of("实习", "校招");
    private static final Set<String> ROLE = Set.of("前端", "后端", "全栈", "开发", "测试", "算法", "运维", "工程师", "数据分析", "研发");
    record Hit(String term, String field, String text) {}
    record Evidence(int weight, List<Hit> hits) {}
    record Field(String name, int weight, List<SkillText.Token> tokens) {
        Field(String name, int weight, String text) {
            this(name, weight, List.copyOf(SkillText.tokens(text)));
        }
    }
    private final List<SkillText.Token> terms;

    KeywordSearch(String input) {
        Map<String,SkillText.Token> unique = new LinkedHashMap<>();
        for (var term : SkillText.tokens(input)) {
            if (!term.chinese()) {
                unique.putIfAbsent(term.key(), term);
                continue;
            }
            var segment = SEPARATOR.matcher(term.text());
            int offset = 0;
            while (segment.find()) {
                add(unique, term.text().substring(offset, segment.start()));
                add(unique, segment.group());
                offset = segment.end();
            }
            add(unique, term.text().substring(offset));
        }
        terms = List.copyOf(unique.values());
    }

    private static void add(Map<String,SkillText.Token> terms, String part) {
        if (part.isEmpty()) return;
        var key = switch (part) {
            case "应届", "应届生", "校园招聘" -> "校招";
            case "实习生" -> "实习";
            default -> part;
        };
        terms.putIfAbsent(key, new SkillText.Token(part, key, true));
    }

    static List<Field> fields(Job job) {
        // The generated summary repeats the tags. Avoid matching its explanatory UI text.
        return List.of(
                new Field("岗位", 6, job.title()),
                new Field("公司", 5, job.company()),
                new Field("方向", 4, job.category()),
                new Field("技能", 3, String.join(",", job.skills())),
                new Field("城市", 2, job.city()),
                new Field("类型", 2, job.jobType()),
                new Field(job.board() ? "学历" : "行业", 1, job.board() ? job.education() : job.industry()),
                new Field("描述", 1, job.board() ? "" : job.description()));
    }

    Evidence evaluate(Job job) { return evaluate(fields(job)); }

    // Each term contributes once, in its highest-priority field.
    Evidence evaluate(List<Field> fields) {
        if (terms.isEmpty()) return null;
        int score = 0;
        var hits = new ArrayList<Hit>();
        for (var term : terms) {
            Hit hit = null;
            for (var field : fields) {
                if (TYPE.contains(term.key()) && !field.name().equals("类型")) continue;
                if (ROLE.contains(term.key()) && field.name().equals("描述")) continue;
                for (var token : field.tokens()) {
                    if (matches(term, token)) {
                        score += field.weight();
                        hit = new Hit(term.text(), field.name(), term.chinese() ? term.key() : token.text());
                        break;
                    }
                }
                if (hit != null) break;
            }
            if (hit == null) return null;
            hits.add(hit);
        }
        return new Evidence(score, hits);
    }

    private boolean matches(SkillText.Token term, SkillText.Token token) {
        if (term.chinese()) return token.key().contains(term.key());
        if (term.key().equals("spring") && token.key().startsWith("spring"))
            return Set.of("springboot","springmvc","springcloud","springsecurity","spring").contains(token.key());
        return term.key().equals(token.key());
    }
}
