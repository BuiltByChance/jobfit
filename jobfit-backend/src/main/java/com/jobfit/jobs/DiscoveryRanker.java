package com.jobfit.jobs;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jobfit.profile.Qualifications;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/** The ranker sees the site corpus and query only. Java retains resumes, ownership and scores. */
@Component
final class DiscoveryRanker {
    static final int MAX_JOBS = 2000;
    private static final int MAX_BYTES = 4 * 1024 * 1024;
    private static final Set<String> FIELDS = Set.of("职位", "公司", "技能", "要求", "职责");
    private static final Set<String> BOARD_FIELDS = Set.of("职位", "公司", "技能", "方向与条件", "城市");
    private static final String INVALID = "请先输入技术词、公司名或至少两个连续汉字。";
    private final HttpClient http;
    private final ObjectMapper json;
    private final URI endpoint;

    record Scope(List<Job> jobs, List<Long> eligible, com.jobfit.profile.Resume resume,
                 Set<Long> saved, String board, String batch) {}
    record Summary(String model, int corpus, int candidates, List<String> terms, List<String> unknown) {}
    record Term(String token, @JsonProperty("document_frequency") int df, double idf,
                Map<String, Integer> fields, @JsonProperty("adjusted_tf") double tf, double contribution) {}
    private record Document(long id, String title, String company, String kind, List<String> skills,
                            String duties, String requirements) {
        static Document from(Job job) {
            // The seed corpus uses two lines. For an unstructured posting keep the
            // whole description in duties unless it has an explicit heading.
            var text = job.description().replace("\r\n", "\n");
            var parts = job.sample() ? text.split("\n", 2)
                    : text.split("(?m)^\\s*(?:任职要求|岗位要求|任职资格|职位要求)\\s*[：:]?\\s*", 2);
            return new Document(job.id(), job.title(), job.company(), job.jobType(), job.skills(),
                    parts[0].strip(), parts.length == 2 ? parts[1].strip() : "");
        }
    }
    @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
    private record Request(String q, List<Document> documents, List<Long> eligible,
                           int page, int size, boolean keepOrder, String board) {}
    private record Hit(long id, double score, List<Term> evidence) {}
    private record Response(String model, int page, int size, int corpus, int candidates, int total,
                            List<String> terms, List<String> unknown, List<Hit> items) {}

    DiscoveryRanker(ObjectMapper json, @Value("${jobfit.ranker.url:}") String base) {
        this.json = json;
        if (!base.isBlank() && !base.matches("http://(?:127\\.0\\.0\\.1|ranker):[1-9][0-9]{0,4}")) {
            throw new IllegalArgumentException("BM25F 服务只接受本机或隔离的 ranker 服务地址");
        }
        endpoint = base.isBlank() ? null : URI.create(base + "/v1/bm25f");
        if (endpoint != null && endpoint.getPort() > 65535) throw new IllegalArgumentException("无效端口");
        http = enabled() ? HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1)
                .proxy(HttpClient.Builder.NO_PROXY).followRedirects(HttpClient.Redirect.NEVER)
                .connectTimeout(Duration.ofSeconds(2)).build() : null;
    }

    boolean enabled() { return endpoint != null; }

    void verify(JobBoard board) {
        var probe = new JobSearch("Java", null, null, null, "board", null, null, null,
                0L, false, "relevance", 1, 1, null);
        var scope = new Scope(board.all(), board.all().stream().map(Job::id).toList(),
                com.jobfit.profile.Resume.sample(), Set.of(), board.version(), board.batch());
        if (search(probe, scope, Duration.ofSeconds(60)).items().isEmpty()) throw unavailable();
    }

    static ResponseStatusException unavailable() {
        return new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                "BM25F 检索暂时不可用，请重试或切换到关键词搜索。");
    }

    JobService.Page search(JobSearch search, Scope scope) {
        return search(search, scope, Duration.ofSeconds(5));
    }

    private JobService.Page search(JobSearch search, Scope scope, Duration timeout) {
        if (!enabled()) throw unavailable();
        if (search.q() == null || search.q().isBlank()) throw Qualifications.invalid(INVALID);
        int page = search.page() == null ? 1 : search.page();
        int size = search.size() == null ? 8 : search.size();
        if (scope.jobs().isEmpty()) {
            return new JobService.Page(List.of(), 0, page, size, scope.saved().size(),
                    new Summary("bm25f", 0, 0, List.of(), List.of()), scope.batch());
        }
        boolean keepOrder = "newest".equals(search.sort()) || "salary".equals(search.sort())
                || "match".equals(search.sort());
        var eligible = keepOrder ? orderedIds(search.sort(), scope) : scope.eligible();
        var docs = scope.board() == null ? scope.jobs().stream().map(Document::from).toList() : null;
        var query = new Request(search.q().strip(), docs, eligible, page, size, keepOrder, scope.board());
        try {
            byte[] payload = json.writeValueAsBytes(query);
            if (payload.length > MAX_BYTES) throw unavailable();
            var request = HttpRequest.newBuilder(endpoint)
                    .timeout(timeout)
                    .header("Content-Type", "application/json")
                    .header("X-JobFit-Client", "jobfit-discovery-v1")
                    .POST(HttpRequest.BodyPublishers.ofByteArray(payload)).build();
            var response = http.send(request, HttpResponse.BodyHandlers.ofByteArray());
            if (response.statusCode() == 400) throw Qualifications.invalid(INVALID);
            if (response.statusCode() != 200 || response.body().length > MAX_BYTES) throw unavailable();
            return combine(query, scope, json.readValue(response.body(), Response.class));
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw unavailable();
        } catch (IOException | IllegalArgumentException ex) {
            throw unavailable();
        }
    }

    // The ranker needs only the relative order of the filtered IDs. Never send
    // resumes, bookmarks or match scores, and always sort before pagination.
    private List<Long> orderedIds(String sort, Scope scope) {
        if (scope.board() != null) {
            // Board IDs are derived from URLs, so date order comes from the snapshot.
            if (!"match".equals(sort)) return scope.eligible();
            var scorer = new MatchEngine.BoardScorer(scope.resume());
            var scores = new HashMap<Long, Integer>();
            for (Job job : scope.jobs()) scores.put(job.id(), scorer.order(job));
            return scope.eligible().stream().sorted(Comparator.<Long>comparingInt(scores::get).reversed()).toList();
        }
        var newest = Comparator.<Long>reverseOrder();
        if ("newest".equals(sort)) return scope.eligible().stream().sorted(newest).toList();
        var eligible = new HashSet<>(scope.eligible());
        var values = new HashMap<Long, Integer>();
        for (var job : scope.jobs()) {
            if (eligible.contains(job.id())) {
                values.put(job.id(), "salary".equals(sort) ? job.salaryMax()
                        : MatchEngine.evaluate(scope.resume(), job).order());
            }
        }
        var order = Comparator.<Long>comparingInt(values::get).reversed().thenComparing(newest);
        return scope.eligible().stream().sorted(order).toList();
    }

    private JobService.Page combine(Request request, Scope scope, Response result) {
        if (result == null || !"bm25f".equals(result.model()) || result.page() != request.page()
                || result.size() != request.size() || result.corpus() != scope.jobs().size()
                || result.candidates() != request.eligible().size() || result.total() < 0
                || result.total() > result.candidates() || result.terms() == null || result.terms().isEmpty()
                || result.terms().stream().anyMatch(t -> t == null || t.isBlank())
                || result.unknown() == null || !result.terms().containsAll(result.unknown())
                || result.items() == null || result.items().size() != Math.min(request.size(),
                        Math.max(0, result.total() - (request.page() - 1) * request.size()))) {
            throw unavailable();
        }
        var positions = new HashMap<Long, Integer>();
        for (int i = 0; i < request.eligible().size(); ++i) positions.put(request.eligible().get(i), i);
        int previous = -1;
        var records = new LinkedHashMap<Long, Job>();
        scope.jobs().forEach(j -> records.put(j.id(), j));
        var items = new ArrayList<JobService.Result>();
        double last = Double.POSITIVE_INFINITY;
        for (var hit : result.items()) {
            Integer position = hit == null ? null : positions.remove(hit.id());
            if (position == null || !records.containsKey(hit.id())
                    || !Double.isFinite(hit.score()) || hit.score() <= 0
                    || (request.keepOrder() ? position <= previous : hit.score() > last)
                    || hit.evidence() == null || hit.evidence().isEmpty()) throw unavailable();
            last = hit.score();
            previous = position;
            double sum = 0;
            var used = new HashSet<String>();
            for (var t : hit.evidence()) {
                if (t == null || !result.terms().contains(t.token()) || result.unknown().contains(t.token())
                        || !used.add(t.token()) || t.df() <= 0 || t.df() > result.corpus()
                        || !positive(t.idf()) || !positive(t.tf()) || !positive(t.contribution())
                        || t.fields() == null || t.fields().isEmpty()
                        || !(scope.board() == null ? FIELDS : BOARD_FIELDS).containsAll(t.fields().keySet())
                        || t.fields().values().stream().anyMatch(n -> n == null || n < 1)) throw unavailable();
                sum += t.contribution();
            }
            if (Math.abs(sum - hit.score()) > 1e-8) throw unavailable();
            var job = records.get(hit.id());
            items.add(new JobService.Result(job, MatchEngine.evaluate(scope.resume(), job),
                    scope.saved().contains(job.id()), List.of(), hit.score(), hit.evidence()));
        }
        return new JobService.Page(items, result.total(), result.page(), result.size(), scope.saved().size(),
                new Summary(result.model(), result.corpus(), result.candidates(), result.terms(), result.unknown()),
                scope.batch());
    }

    private boolean positive(double value) { return value > 0 && Double.isFinite(value); }
}
