package com.jobfit.profile;

import java.text.Normalizer;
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
    public static final List<Entry> TERMS = List.of(
            term("Java"), term("JavaScript", "JS"), term("TypeScript", "TS"),
            term("Vue", "Vue 3", "Vue3", "Vue.js", "VueJS"), term("React", "React.js", "ReactJS"),
            term("Node.js", "NodeJS"), term("Angular"), term("Next.js"), term("Nuxt"),
            term("HTML"), term("HTML5"), term("CSS"), term("CSS3"), term("Sass"), term("Less"),
            term("Ajax"), term("Vite"), term("Webpack"), term("Pinia"), term("Vue Router"),
            term("ECharts"), term("Three.js"), term("Cesium"), term("SVG"), term("微信小程序"),
            term("Spring Boot", "SpringBoot", "Spring-Boot"),
            term("Spring Cloud", "SpringCloud", "Spring-Cloud"),
            term("Spring MVC", "SpringMVC", "Spring-MVC"),
            term("Spring Security", "SpringSecurity", "Spring-Security"), term("Spring"),
            term("MyBatis-Plus", "MyBatis Plus", "MyBatisPlus"), term("MyBatis"),
            term("Hibernate"), term("JPA"), term("Maven"), term("Gradle"), term("Netty"),
            term("Python", "Py"), term("FastAPI"), term("Django"), term("Flask"),
            term("Go", "Golang"), term("C++"), term("C#", "CSharp"), term("C"), term(".NET", "dotnet"),
            term("Rust"), term("PHP"), term("Kotlin"), term("Android"), term("Swift"), term("iOS"),
            term("STM32"), term("FreeRTOS"), term("嵌入式"), term("单片机"),
            term("MySQL"), term("SQL"), term("PostgreSQL", "Postgres"), term("Oracle"),
            term("SQLite"), term("Redis"), term("MongoDB"), term("Elasticsearch"), term("ClickHouse"),
            term("RabbitMQ"), term("Kafka"), term("gRPC"), term("HTTP"), term("TCP/IP"), term("WebSocket"),
            term("Docker"), term("Kubernetes", "K8s"), term("Nginx"), term("Caddy"),
            term("Git"), term("GitHub Actions"), term("Jenkins"), term("Linux"), term("Unix"), term("Windows"),
            term("Vitest"), term("Jest"), term("JUnit", "JUnit 5", "JUnit5"), term("Mockito"),
            term("Playwright"), term("Selenium"), term("JMeter"), term("Pytest"), term("Postman"),
            term("Airflow"), term("Prefect"), term("Spark"), term("Hadoop"), term("Flink"),
            term("NumPy"), term("Pandas"), term("Matplotlib"), term("Tableau"), term("Excel"), term("VBA"),
            term("PyTorch"), term("TensorFlow"), term("PaddlePaddle"), term("DeepSpeed"),
            term("LangChain"), term("LlamaIndex"), term("Prompt"), term("RAG"), term("MCP"),
            term("大模型 API", "大模型API"), term("大模型评测"), term("模型量化"),
            term("单元测试"), term("接口测试"), term("自动化测试"), term("功能测试"), term("性能测试"),
            term("代码评审"), term("分布式系统"), term("并行计算"), term("文件系统"),
            term("数据清洗"), term("数据结构"), term("推荐系统"), term("算法"));

    private static final Pattern SPACES = Pattern.compile("(?U)\\s+");
    private static final Pattern JAVA_VERSION = Pattern.compile("java[1-9][0-9]?\\+?");
    private static final Pattern PYTHON_VERSION = Pattern.compile("python[23](?:\\.[0-9]{1,2}){0,2}\\+?");
    private static final Pattern VUE_VERSION = Pattern.compile("vue[23](?:\\.[0-9]{1,2}){0,2}\\+?");
    private static final Pattern CPP_VERSION = Pattern.compile("c\\+\\+(?:98|03|11|14|17|20|23|26)\\+?");
    private static final Map<String, String> KEYS = initialize();

    private static Entry term(String label, String... aliases) {
        return new Entry(label, List.of(aliases));
    }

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
