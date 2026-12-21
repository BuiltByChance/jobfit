package com.jobfit.profile;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

public final class Qualifications {
    public static final List<String> DEGREES = List.of("不限", "大专", "本科", "硕士", "博士");
    private static final Map<String, String> ALIASES = Map.ofEntries(
            Map.entry("vue.js", "vue"), Map.entry("vuejs", "vue"), Map.entry("vue3", "vue"),
            Map.entry("react.js", "react"), Map.entry("reactjs", "react"),
            Map.entry("js", "javascript"), Map.entry("ts", "typescript"),
            Map.entry("nodejs", "node.js"), Map.entry("postgres", "postgresql"),
            Map.entry("k8s", "kubernetes"), Map.entry("py", "python"),
            Map.entry("golang", "go"), Map.entry("spring-boot", "springboot"),
            Map.entry("spring-cloud", "springcloud"), Map.entry("spring-mvc", "springmvc"),
            Map.entry("spring-security", "springsecurity"));

    private Qualifications() {}

    public static String key(String skill) {
        String clean = skill.toLowerCase(Locale.ROOT).replaceAll("\\s+", "");
        return ALIASES.getOrDefault(clean, clean);
    }

    public static List<String> normalizeSkills(List<String> skills) {
        if (skills == null || skills.size() > 30) {
            throw invalid("技能最多 30 项");
        }
        Map<String, String> result = new LinkedHashMap<>();
        for (String value : skills) {
            if (value == null || value.isBlank() || value.strip().length() > 30 || value.matches("(?s).*[,，、\\p{Cntrl}].*")) {
                throw invalid("请将技能分开填写，每项 1–30 字");
            }
            result.putIfAbsent(key(value), value.strip());
        }
        return List.copyOf(result.values());
    }

    public static String education(String degree) {
        if (!DEGREES.contains(degree)) throw invalid("请选择有效的学历");
        return degree;
    }

    public static ResponseStatusException invalid(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }
}
