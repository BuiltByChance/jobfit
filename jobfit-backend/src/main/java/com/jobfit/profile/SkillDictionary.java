package com.jobfit.profile;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.text.Normalizer;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/** The editor and matcher share the same public vocabulary, never a user's resume. */
public final class SkillDictionary {
    private SkillDictionary() {}

    public record Entry(String label, List<String> aliases) {}

    // Each group is a single skill. Do not equate related technologies (e.g. Java and JavaScript).
    public static final List<Entry> TERMS = readTerms();

    private static List<Entry> readTerms() {
        try (var input = SkillDictionary.class.getResourceAsStream("/skills.json")) {
            if (input == null) throw new IllegalStateException("缺少技能词表");
            Entry[] entries = new ObjectMapper().readValue(input, Entry[].class);
            return Arrays.stream(entries).map(e -> new Entry(e.label(), List.copyOf(e.aliases()))).toList();
        } catch (IOException e) {
            throw new IllegalStateException("技能词表格式无效", e);
        }
    }

    private static final Pattern SPACES = Pattern.compile("(?U)\\s+");
    private static final Pattern JAVA_VERSION = Pattern.compile("java[1-9][0-9]?\\+?");
    private static final Pattern PYTHON_VERSION = Pattern.compile("python[23](?:\\.[0-9]{1,2}){0,2}\\+?");
    private static final Pattern VUE_VERSION = Pattern.compile("vue[23](?:\\.[0-9]{1,2}){0,2}\\+?");
    private static final Pattern CPP_VERSION = Pattern.compile("c\\+\\+(?:98|03|11|14|17|20|23|26)\\+?");
    private static final Map<String, String> KEYS = initialize();

    private static Map<String, String> initialize() {
        Map<String, String> keys = new HashMap<>();
        for (Entry term : TERMS) {
            String key = normalize(term.label());
            register(keys, key, key);
            for (String alias : term.aliases()) {
                register(keys, normalize(alias), key);
            }
        }
        return Map.copyOf(keys);
    }

    private static void register(Map<String, String> keys, String name, String key) {
        String previous = keys.putIfAbsent(name, key);
        if (previous != null && !previous.equals(key)) {
            throw new IllegalArgumentException("重复的技能名称：" + name);
        }
    }

    private static String normalize(String text) {
        String value = Normalizer.normalize(text, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT);
        return SPACES.matcher(value).replaceAll("");
    }

    public static String key(String text) {
        String normalized = normalize(text);
        if (JAVA_VERSION.matcher(normalized).matches()) return "java";
        if (PYTHON_VERSION.matcher(normalized).matches()) return "python";
        if (VUE_VERSION.matcher(normalized).matches()) return "vue";
        if (CPP_VERSION.matcher(normalized).matches()) return "c++";
        return KEYS.getOrDefault(normalized, normalized);
    }
}
