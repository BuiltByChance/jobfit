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
        analysis3, analysis3NoNotes, analysis4, analysis5;

        boolean usesTagChoices() { return this == analysis4 || this == analysis5; }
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
    private static final Set<String> STATUS = Set.of("direct", "related", "boundary", "missing");
    final Version version;
    final String digest;
    private final String prompt;

    ReviewPrompt(Version version) {
        this.version = version;
        prompt = ReviewLibrary.read(version == Version.analysis3NoNotes ? "analysis3.txt" : version.name() + ".txt");
        try {
            String material = prompt + "\n" + FORMAT
                    + (version == Version.analysis3NoNotes ? "" : "\n" + ReviewLibrary.read("guides.json"));
            digest = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(material.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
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
        addParts(context, "岗位", input.posting);
        addParts(context, "简历", input.resume);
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

    private static void addParts(ObjectNode context, String key, List<ReviewInput.Part> parts) {
        var array = context.putArray(key);
        parts.forEach(p -> array.addObject().put("编号", p.span().number()).put("原句", p.text()));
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
                || data.path("items").size() > 5) throw new Rejected(Reject.FORMAT);
        var items = new ArrayList<Item>();
        var seen = new HashSet<String>();
        var reason = Reject.EMPTY;
        for (var row : data.get("items")) {
            try {
                var item = resolve(input, row);
                if (seen.add(item.point())) items.add(item);
            } catch (Rejected ex) {
                reason = ex.reason;
            }
        }
        // A defective item cannot escape through another item's tip or refs. Show the omitted count.
        if (items.isEmpty()) throw new Rejected(reason);
        return new Advice(List.copyOf(items), data.get("items").size() - items.size());
    }

    private Item resolve(ReviewInput input, JsonNode row) {
        if (!row.isObject() || row.size() != 6 || !row.path("point").isTextual()
                || !row.path("anchor").isTextual() || !row.path("action").isTextual() || !row.path("status").isTextual()
                || !row.path("refs").isArray()) throw new Rejected(Reject.FORMAT);
        var target = at(input.posting, row.path("job"));
        String point = row.get("point").textValue().strip();
        String status = row.get("status").textValue();
        if (point.isBlank() || point.length() > 48) throw new Rejected(Reject.CITATION);
        if (version.usesTagChoices() && !input.tags.isEmpty()
                && (!input.tags.contains(point) || !ReviewInput.tagsIn(target).contains(point))) {
            throw new Rejected(Reject.CITATION);
        }
        if (!target.text().contains(point)) {
            // Restore ONLY width variants of the same space. Indexes are unchanged. Never use fuzzy
            // matching for a different digit, qualifier, technology, or choice of alternatives.
            String line = target.text().replace('　', ' ');
            String requested = point.replace('　', ' ');
            int start = line.indexOf(requested);
            if (start < 0 || start != line.lastIndexOf(requested)) throw new Rejected(Reject.CITATION);
            point = target.text().substring(start, start + point.length());
        }
        // A complete requirement may be quoted with or without its final stop. Only
        // restore it from that exact sentence, never expand a fragment or a board tag.
        if (!input.summary && target.text().length() <= 48 && target.text().equals(point + "。"))
            point = target.text();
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
                row.get("anchor").textValue().strip());
    }

    private static ReviewInput.Part at(List<ReviewInput.Part> parts, JsonNode id) {
        if (!id.isIntegralNumber() || !id.canConvertToInt() || id.intValue() < 1 || id.intValue() > parts.size())
            throw new Rejected(Reject.CITATION);
        return parts.get(id.intValue() - 1);
    }
}
