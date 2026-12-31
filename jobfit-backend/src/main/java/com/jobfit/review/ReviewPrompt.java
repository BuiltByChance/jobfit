package com.jobfit.review;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Set;

import static com.jobfit.review.ReviewInput.JSON;

/** Compare a whole document pair. The model selects references, the server resolves them. */
final class ReviewPrompt {
    enum Version {
        analysis3, analysis3NoNotes, analysis4, analysis5, analysis6, analysis7, analysis8, analysis9, analysis10;

        boolean usesTagChoices() { return this != analysis3 && this != analysis3NoNotes; }
        boolean checkPlan() { return this == analysis9 || this == analysis10; }
        boolean distinguishTools() { return this == analysis7 || this == analysis8 || checkPlan(); }
        boolean separateCriteria() { return this == analysis6 || distinguishTools(); }
        int itemLimit() { return separateCriteria() ? 8 : 5; }
    }
    enum Reject { FORMAT, CITATION, UNSAFE, EMPTY }

    record Item(ReviewInput.Span target, String point, String status,
                List<ReviewInput.Span> evidence, String action, String tip, boolean localEvidence) {}
    record Advice(List<Item> items, int omitted) {}

    static final class Rejected extends RuntimeException {
        final Reject reason;
        Rejected(Reject reason) {
            super(reason.name());
            this.reason = reason;
        }
    }

    private static final JsonNode FORMAT = format();
    private static final JsonNode VERSIONS = versions();
    private static final Set<String> STATUS = Set.of("direct", "related", "boundary", "missing");
    final Version version;
    final String digest;
    private final String prompt;

    // Historical/ablation templates can be replayed by tests but never selected by a browser.
    static ReviewPrompt serving(org.springframework.core.env.Environment env) {
        var selected = switch (env.getProperty("JOBFIT_AI_PROMPT", "analysis10")) {
            case "analysis6" -> Version.analysis6;
            case "analysis7" -> Version.analysis7;
            case "analysis10" -> Version.analysis10;
            default -> throw new IllegalStateException("未发布的 JOBFIT_AI_PROMPT 版本");
        };
        var release = new ReviewPrompt(selected);
        if (!release.digest.equals(env.getProperty("JOBFIT_AI_PROMPT_DIGEST", release.digest)))
            throw new IllegalStateException("JOBFIT_AI_PROMPT_DIGEST 与本次发布不符");
        return release;
    }

    ReviewPrompt(Version version) {
        this.version = version;
        prompt = ReviewLibrary.read(version == Version.analysis3NoNotes ? "analysis3.txt" : version.name() + ".txt");
        try {
            String material = prompt + "\n" + FORMAT
                    + (version == Version.analysis3NoNotes ? "" : "\n" + ReviewLibrary.read("guides.json"));
            digest = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(material.getBytes(StandardCharsets.UTF_8)));
            if (!digest.equals(VERSIONS.path(version.name()).textValue()))
                throw new IllegalStateException("提示词、输出格式或资料与登记版本不符 " + version);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static JsonNode versions() {
        try {
            var names = JSON.readTree(ReviewLibrary.read("versions.json"));
            if (names.isObject() && names.size() == Version.values().length
                    && java.util.Arrays.stream(Version.values())
                    .allMatch(v -> names.path(v.name()).asText().matches("[0-9a-f]{64}"))) return names;
        } catch (IOException ignored) { }
        throw new IllegalStateException("提示词版本清单错误");
    }

    private static JsonNode format() {
        try {
            return JSON.readTree("""
                {"type":"json_schema","json_schema":{"name":"jobfit_analysis","strict":true,"schema":{
                  "type":"object","additionalProperties":false,
                  "properties":{"items":{"type":"array","items":{"type":"object","additionalProperties":false,
                   "properties":{
                     "job":{"type":"integer"},"point":{"type":"string"},
                     "refs":{"type":"array","items":{"type":"integer"}},
                     "status":{"type":"string","enum":["direct","related","boundary","missing"]},
                     "action":{"type":"string","enum":["join","task","method","verify","result","keep","scope","skip"]},
                     "anchor":{"type":"string"}},
                   "required":["job","point","refs","status","action","anchor"]}}},
                  "required":["items"]}}}
                """);
        } catch (IOException e) {
            throw new IllegalStateException("建议格式配置错误");
        }
    }

    ObjectNode request(ReviewInput input, String model) {
        var context = JSON.createObjectNode();
        context.put("岗位来源", input.summary ? "岗位摘要，只有提及信息" : "用户提供的岗位描述");
        var requirements = ReviewRequirement.from(input, version.separateCriteria());
        var jobs = context.putArray("岗位");
        for (int i = 0; i < requirements.size(); i++)
            jobs.addObject().put("编号", i + 1).put("原句", requirements.get(i).text());
        var cv = context.putArray("简历");
        input.resume.forEach(p -> cv.addObject().put("编号", p.span().number()).put("原句", p.text()));
        if (version != Version.analysis3NoNotes) {
            var notes = context.putArray("参考提示");
            ReviewLibrary.retrieve(input).forEach(guide -> notes.add(guide.note()));
        }
        var req = JSON.createObjectNode().put("model", model).put("temperature", 0)
                .put("enable_thinking", false).put("max_tokens", 1300);
        var messages = req.putArray("messages");
        messages.addObject().put("role", "system").put("content", prompt);
        messages.addObject().put("role", "user").put("content", context.toString());
        // For compact sources, constrain choices to actual labels rather than letting the model
        // treat an entire "Vue、React、TypeScript" list as one shared requirement.
        JsonNode format = FORMAT.deepCopy();
        if (version.usesTagChoices() && !input.tags.isEmpty()) {
            var descriptor = (ObjectNode) format.at("/json_schema/schema/properties/items/items/properties/point");
            var choices = descriptor.putArray("enum");
            input.tags.forEach(choices::add);
        }
        req.set("response_format", format);
        return req;
    }

    Advice verify(ReviewInput input, String response) {
        JsonNode data;
        try {
            if (response == null || response.length() > 8000) throw new Rejected(Reject.FORMAT);
            data = JSON.readTree(response);
        } catch (IOException e) {
            throw new Rejected(Reject.FORMAT);
        }
        if (!data.isObject() || data.size() != 1 || !data.path("items").isArray()
                || data.path("items").size() > version.itemLimit()) throw new Rejected(Reject.FORMAT);
        var items = new ArrayList<Item>();
        var requirements = ReviewRequirement.from(input, version.separateCriteria());
        var seen = new HashSet<String>();
        var reason = Reject.EMPTY;
        for (var row : data.get("items")) {
            try {
                var item = resolve(input, requirements, row);
                if (seen.add(item.point())) items.add(item);
            } catch (Rejected ex) {
                reason = ex.reason;
            }
        }
        // A defective item cannot escape through another item's tip or refs. Show the omitted count.
        if (items.isEmpty()) throw new Rejected(reason);
        return new Advice(List.copyOf(items), data.get("items").size() - items.size());
    }

    private Item resolve(ReviewInput input, List<ReviewRequirement> requirements, JsonNode row) {
        if (!row.isObject() || row.size() != 6 || !row.path("point").isTextual()
                || !row.path("anchor").isTextual() || !row.path("action").isTextual() || !row.path("status").isTextual()
                || !row.path("refs").isArray()) throw new Rejected(Reject.FORMAT);
        var requirement = at(requirements, row.path("job"));
        var target = requirement.source();
        String excerpt = requirement.text();
        String point = row.get("point").textValue().strip();
        String status = row.get("status").textValue();
        if (point.isBlank() || point.length() > 48) throw new Rejected(Reject.CITATION);
        if (version.usesTagChoices() && !input.tags.isEmpty()
                && (!input.tags.contains(point) || !ReviewInput.tagsIn(target).contains(point))) {
            throw new Rejected(Reject.CITATION);
        }
        if (!excerpt.contains(point)) {
            // Restore ONLY width variants of the same space. Indexes are unchanged. Never use fuzzy
            // matching for a different digit, qualifier, technology, or choice of alternatives.
            String line = excerpt.replace('　', ' ');
            String requested = point.replace('　', ' ');
            int start = line.indexOf(requested);
            if (start < 0 || start != line.lastIndexOf(requested)) throw new Rejected(Reject.CITATION);
            point = excerpt.substring(start, start + point.length());
        }
        // A complete requirement may be quoted with or without its final stop. Only
        // restore it from that exact sentence, never expand a fragment or a board tag.
        if (!input.summary && excerpt.length() <= 48 && excerpt.equals(point + "。"))
            point = excerpt;
        if (!STATUS.contains(status) || row.get("refs").size() > 4
                || row.get("refs").isEmpty() != status.equals("missing")) throw new Rejected(Reject.FORMAT);

        var refs = new ArrayList<ReviewInput.Part>();
        for (var id : row.get("refs")) {
            var part = at(input.resume, id);
            if (refs.contains(part)) throw new Rejected(Reject.CITATION);
            refs.add(part);
        }
        refs.sort(java.util.Comparator.comparingInt(p -> p.span().number()));
        return ReviewChecks.check(input, target, point, status, refs, row.get("action").textValue(),
                row.get("anchor").textValue().strip(), version);
    }

    private static <T> T at(List<T> parts, JsonNode id) {
        if (!id.isIntegralNumber() || !id.canConvertToInt() || id.intValue() < 1 || id.intValue() > parts.size())
            throw new Rejected(Reject.CITATION);
        return parts.get(id.intValue() - 1);
    }
}
