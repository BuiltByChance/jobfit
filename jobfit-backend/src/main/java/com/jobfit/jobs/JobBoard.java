package com.jobfit.jobs;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jobfit.profile.Qualifications;
import com.jobfit.profile.SkillDictionary;
import java.io.BufferedReader;
import java.io.IOException;
import java.net.URI;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.DigestInputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.*;
import java.util.stream.Collectors;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** Immutable projection supplied by the operator, never a path from an HTTP request. */
@Component
final class JobBoard {
    static final long BASE = 1L << 52;
    static final ZoneId ZONE = ZoneId.of("Asia/Shanghai");
    static final Set<String> TERMS = SkillDictionary.TERMS.stream()
            .map(SkillDictionary.Entry::label).collect(Collectors.toUnmodifiableSet());
    static final Comparator<Job> NEWEST = Comparator.comparing(Job::checkedOn).reversed()
            .thenComparingLong(Job::id);

    record Info(String batch, LocalDate asOf, LocalDate latest, int count, int interns, int tagged, int expired) {}
    record Header(String format, String batch, LocalDate asOf, int count) {}
    record Entry(long id, String title, String company, String category, List<String> cities,
                 String jobType, String education, List<String> requiredTags, List<String> dutyTags,
                 List<String> titleTags, String url, LocalDate observed, LocalDate deadline) {
        Job view(boolean archived) {
            URI uri = URI.create(url);
            if (id != key(url) || !"https".equals(uri.getScheme()) || uri.getHost() == null
                    || uri.getRawUserInfo() != null || uri.getPort() != -1 || url.length() > 1024
                    || title.isBlank() || title.length() > 240 || company.isBlank() || company.length() > 120
                    || category.length() > 32 || String.join("、", cities).length() > 240
                    || cities.stream().anyMatch(c -> c.isBlank() || c.length() > 24 || c.contains("、"))
                    || !Set.of("实习", "校招").contains(jobType) || observed == null
                    || (!education.isEmpty() && !Qualifications.DEGREES.contains(education))) {
                throw new IllegalArgumentException("岗位精简字段不符合规范");
            }
            var tags = new LinkedHashSet<String>();
            var text = new ArrayList<String>();
            collect("任职要求", requiredTags, tags, text);
            collect("岗位职责", dutyTags, tags, text);
            collect("职位名称", titleTags, tags, text);
            String description = tags.isEmpty() ? "未识别出词表中的技能，请查看招聘原文。" : String.join("\n", text);
            return new Job(id, title, company, "", category, String.join("、", cities), jobType,
                    null, null, education, null, List.copyOf(tags), description, false, "UNKNOWN",
                    archived ? "Job Radar · 历史收藏" : "Job Radar", url, observed, deadline);
        }

        private static void collect(String name, List<String> labels, Set<String> tags, List<String> text) {
            if (!TERMS.containsAll(labels) || new HashSet<>(labels).size() != labels.size()) {
                throw new IllegalArgumentException("岗位标签与共享词表不一致");
            }
            if (!labels.isEmpty()) text.add(name + "提到　" + String.join("、", labels));
            tags.addAll(labels);
        }
    }

    private final Header header;
    private final String version;
    private final Map<Long, Job> jobs;
    private final Map<Long, String> snapshots;
    private final Map<Long, List<KeywordSearch.Field>> tokens;
    private final List<Job> newest;
    private final JobService.Facets facets;
    private final LocalDate latest;
    private final int interns;
    private final int tagged;
    private final ObjectMapper json;

    JobBoard(ObjectMapper json, @Value("${jobfit.board.file:}") String file) throws IOException {
        this.json = json;
        Map<Long, Job> records = new HashMap<>();
        Map<Long, String> inputs = new HashMap<>();
        if (!file.isBlank()) {
            var path = Path.of(file);
            if (Files.size(path) > 64 * 1024 * 1024) throw new IOException("岗位精简文件过大");
            var digest = sha();
            try (var stream = new DigestInputStream(Files.newInputStream(path), digest);
                 var reader = new BufferedReader(new java.io.InputStreamReader(stream, StandardCharsets.UTF_8))) {
                header = json.readValue(reader.readLine(), Header.class);
                if (!"jobfit-board-v1".equals(header.format()) || !header.batch().matches("[0-9a-f]{20}")
                        || header.count() < 1 || header.count() > 50000 || header.asOf() == null) {
                    throw new IOException("岗位精简文件头无效");
                }
                for (String line; (line = reader.readLine()) != null;) {
                    Entry entry = json.readValue(line, Entry.class);
                    if (records.size() >= header.count() || line.length() > 8192
                            || records.putIfAbsent(entry.id(), entry.view(false)) != null) {
                        throw new IOException("岗位精简文件存在冲突或超出范围");
                    }
                    inputs.put(entry.id(), line);
                }
            }
            if (records.size() != header.count()) throw new IOException("岗位精简文件不完整");
            version = HexFormat.of().formatHex(digest.digest());
        } else {
            header = null;
            version = null;
        }
        jobs = Map.copyOf(records);
        snapshots = Map.copyOf(inputs);
        newest = jobs.values().stream().sorted(NEWEST).toList();
        tokens = newest.stream().collect(Collectors.toUnmodifiableMap(Job::id, KeywordSearch::fields));
        latest = newest.isEmpty() ? null : newest.getFirst().checkedOn();
        interns = (int) newest.stream().filter(j -> j.jobType().equals("实习")).count();
        tagged = (int) newest.stream().filter(j -> !j.skills().isEmpty()).count();
        var cities = newest.stream().flatMap(j -> Arrays.stream(j.city().split("、")))
                .filter(c -> !c.isBlank()).distinct().sorted().toList();
        var categories = newest.stream().map(Job::category).filter(s -> !s.isBlank()).distinct().sorted().toList();
        facets = new JobService.Facets(cities, categories);
    }

    static long key(String url) {
        byte[] bytes = sha().digest(url.getBytes(StandardCharsets.UTF_8));
        return BASE + (ByteBuffer.wrap(bytes).getLong() >>> 12);
    }

    private static MessageDigest sha() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException(ex);
        }
    }

    static boolean isBoard(long id) { return id >= BASE; }
    static boolean expired(Job job, LocalDate day) {
        return job.deadline() != null && job.deadline().isBefore(day);
    }
    JobService.Facets facets() { return facets; }
    boolean present() { return header != null; }
    List<Job> all() { return newest; }
    String version() { return version; }
    Job lookup(long id) { return jobs.get(id); }
    String snapshot(long id) { return snapshots.get(id); }
    KeywordSearch.Evidence evidence(KeywordSearch search, Job job) {
        return search.evaluate(tokens.get(job.id()));
    }

    Job resolve(long id, String snapshot) {
        Job current = lookup(id);
        if (current != null) return current;
        try {
            var archived = json.readValue(snapshot, Entry.class);
            if (archived.id() != id) throw new IllegalStateException("收藏与岗位不符");
            return archived.view(true);
        } catch (IOException e) {
            throw new IllegalStateException("历史收藏读取失败", e);
        }
    }

    Info info() {
        if (!present()) return null;
        var day = LocalDate.now(ZONE);
        int expired = (int) newest.stream().filter(j -> expired(j, day)).count();
        return new Info(header.batch(), header.asOf(), latest, jobs.size(), interns, tagged, expired);
    }
}
