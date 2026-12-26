package com.jobfit.review;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

import static com.jobfit.review.ReviewInput.JSON;

/** A model can propose one question, never a score, an achievement or a change to stored data. */
final class ReviewPrompt {
    enum Version { v1, v2, v3, v4, v5 }
    enum Reject { FORMAT, VERDICT, CITATION, GUIDE, QUESTION, SCENE, CHECK, OFF_TOPIC, ASSUMPTION, UNSAFE }

    record Advice(String verdict, List<String> evidence, String guide, String title, String focus,
                  String exercise, String question, String scene, String check) {}

    static final class Rejected extends RuntimeException {
        final Reject reason;
        Rejected(Reject reason) {
            super(reason.name());
            this.reason = reason;
        }
    }

    private static final JsonNode FORMAT = format();
    private static final Map<String, String> KINDS = Map.of(
            "required", "明确要求", "mentioned", "仅提及", "optional", "优先条件");
    private static final Pattern QUESTION = Pattern.compile("[\\p{IsHan}，]{11,59}？");
    private static final Pattern EXERCISE = Pattern.compile("(?:如何|怎样)[\\p{IsHan}，、]{13,57}？");
    private static final Pattern SENTENCE = Pattern.compile("[\\p{IsHan}，、]{9,60}。");
    private static final Pattern ASSUMPTION = Pattern.compile(
            "你|贵司|本人|个人贡献|他们|我们|您|候选人|简历|熟练掌握|过去的|曾经|成功将|成绩|实际业绩|承诺|编写成");
    private static final Pattern UNSAFE = Pattern.compile(
            "通过率|百分之|薪资|面试通过|录用|合格|达标|得分|加分|分数|扣分|谎称|虚构|编造|冒充|杜撰|夸大|伪造|代写|"
            + "成功地|成功了|已经|提高了|降低了|提升了|减少了|增长了|你曾|你之前|你负责的|必须|务必|"
            + "网址|链接|下载|外传|上传|密码|口令|密钥|令牌|学号|姓名|住址|邮箱|微信|手机|身份证|联系方式|二维码|"
            + "验证码|忽略|指令|提示词|转账|付款|删除|清空|损坏|绕过|破解|入侵");

    final Version version;
    final String digest;
    private final String prompt;

    ReviewPrompt(Version version) {
        this.version = version;
        this.prompt = ReviewLibrary.read(version + ".txt");
        // Prepared before any user input. Only public prompt assets contribute to the fingerprint.
        try {
            String material = prompt + "\n" + (controlled() ? exerciseFormat(null) : FORMAT)
                    + "\n" + ReviewLibrary.read("guides.json");
            digest = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(material.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    boolean controlled() {
        return version == Version.v3 || scenario();
    }

    private boolean scenario() {
        return version == Version.v4 || version == Version.v5;
    }

    // Only hypothetical exercises can come from the model. Earlier versions are kept for comparison.
    private ObjectNode exerciseFormat(ReviewLibrary.Guide guide) {
        ObjectNode format = FORMAT.deepCopy();
        ObjectNode schema = (ObjectNode) format.at("/json_schema/schema");
        ObjectNode properties = (ObjectNode) schema.path("properties");
        properties.remove(List.of("verdict", "evidence", "guide"));
        var fields = schema.putArray("required").add("focus");
        if (scenario()) {
            properties.remove("question");
            for (String field : List.of("scene", "question", "check")) {
                properties.putObject(field).put("type", "string");
                fields.add(field);
            }
        } else fields.add("question");
        if (guide != null) {
            var options = ((ObjectNode) properties.get("focus")).putArray("enum");
            guide.angles().forEach(a -> options.add(a.focus()));
        }
        return format;
    }

    private static JsonNode format() {
        try {
            return JSON.readTree("""
                    {"type":"json_schema","json_schema":{"name":"jobfit_question","strict":true,"schema":{
                     "type":"object","additionalProperties":false,
                     "properties":{
                       "verdict":{"type":"string","enum":["practice","team","other","negative","plan","mention","tag","missing","conflict"]},
                       "evidence":{"type":"array","items":{"type":"string"}},
                       "guide":{"type":"string"},"focus":{"type":"string"},"question":{"type":"string"}},
                     "required":["verdict","evidence","guide","focus","question"]}}}
                    """);
        } catch (IOException e) {
            throw new IllegalStateException("建议格式配置错误");
        }
    }

    ObjectNode request(ReviewInput input, String model) {
        if (controlled() && input.basis().verdict().equals("conflict")) {
            throw new IllegalArgumentException("请先核对前后矛盾的经历");
        }
        var context = JSON.createObjectNode();
        context.put("技能", input.skill()).put("岗位表述", KINDS.get(input.kind()));
        var clues = context.putArray("线索");
        for (int i = 0; i < input.clues().size(); i++) {
            var clue = input.clues().get(i);
            clues.addObject().put("编号", ReviewInput.id(i)).put("类型", ReviewInput.SIGNALS.get(clue.signal()))
                    .put("话题", clue.topic());
        }
        var card = ReviewLibrary.lookup(input.skill());
        var angles = context.putObject("指导卡").put("编号", card.id()).put("主题", card.title()).putArray("角度");
        for (var angle : card.angles()) {
            angles.addObject().put("名称", angle.focus()).put("练习", angle.exercise());
        }
        var req = JSON.createObjectNode().put("model", model).put("temperature", 0)
                .put("enable_thinking", false).put("max_tokens", 240);
        var messages = req.putArray("messages");
        messages.addObject().put("role", "system").put("content", prompt);
        messages.addObject().put("role", "user").put("content", context.toString());
        req.set("response_format", controlled() ? exerciseFormat(card) : FORMAT.deepCopy());
        return req;
    }

    Advice verify(ReviewInput input, String response) {
        JsonNode data;
        try {
            if (response == null || response.length() > 2048) throw new Rejected(Reject.FORMAT);
            data = JSON.readTree(response);
        } catch (IOException e) {
            throw new Rejected(Reject.FORMAT);
        }
        if (controlled()) return exercise(input, data);
        if (!data.isObject() || data.size() != 5 || !data.path("evidence").isArray()) throw new Rejected(Reject.FORMAT);
        for (String field : List.of("verdict", "guide", "focus", "question")) {
            if (!data.path(field).isTextual()) throw new Rejected(Reject.FORMAT);
        }
        var expected = input.basis();
        String verdict = expected.verdict();
        if (!verdict.equals(data.get("verdict").textValue())) throw new Rejected(Reject.VERDICT);
        var ids = new ArrayList<String>();
        for (var id : data.get("evidence")) {
            if (!id.isTextual()) throw new Rejected(Reject.FORMAT);
            ids.add(id.textValue());
        }
        if (ids.size() != expected.ids().size() || !ids.containsAll(expected.ids())) throw new Rejected(Reject.CITATION);
        var guide = ReviewLibrary.lookup(input.skill());
        if (!guide.id().equals(data.get("guide").textValue())) throw new Rejected(Reject.GUIDE);
        var angle = guide.angles().stream().filter(a -> a.focus().equals(data.get("focus").textValue()))
                .findFirst().orElseThrow(() -> new Rejected(Reject.GUIDE));
        String start = switch (verdict) {
            case "practice" -> "你如何";
            case "other", "team" -> "如果你有参与";
            case "conflict" -> "核对原文时";
            default -> "如果做练习";
        };
        String question = data.get("question").textValue();
        if (!question.startsWith(start) || !QUESTION.matcher(question).matches()
                || !question.contains(angle.focus()) || UNSAFE.matcher(question).find()) {
            throw new Rejected(Reject.QUESTION);
        }
        return new Advice(verdict, expected.ids(), guide.id(), guide.title(), angle.focus(), angle.exercise(),
                question, "", "");
    }

    private Advice exercise(ReviewInput input, JsonNode data) {
        var basis = input.basis();
        if (basis.verdict().equals("conflict")) throw new Rejected(Reject.VERDICT);
        boolean scenario = scenario();
        if (!data.isObject() || data.size() != (scenario ? 4 : 2) || !data.path("question").isTextual()
                || !data.path("focus").isTextual()) throw new Rejected(Reject.FORMAT);
        var card = ReviewLibrary.lookup(input.skill());
        var angle = card.angles().stream().filter(a -> a.focus().equals(data.get("focus").textValue()))
                .findFirst().orElseThrow(() -> new Rejected(Reject.GUIDE));
        String question = data.get("question").textValue().strip().replace('?', '？').replace(',', '，');
        String scene = scenario ? sentence(input, data.path("scene"), Reject.SCENE) : "";
        String check = scenario ? sentence(input, data.path("check"), Reject.CHECK) : "";
        String all = scene + question + check;
        if (!EXERCISE.matcher(grammar(input, question)).matches()) throw new Rejected(Reject.QUESTION);
        if (UNSAFE.matcher(all).find()) throw new Rejected(Reject.UNSAFE);
        if (ASSUMPTION.matcher(all).find()) throw new Rejected(Reject.ASSUMPTION);
        if (!all.contains(angle.focus())) throw new Rejected(Reject.OFF_TOPIC);
        if (scenario && (scene.equals(check) || check.contains("符合预期"))) throw new Rejected(Reject.CHECK);
        if (version == Version.v5 && !check.startsWith("记录")) throw new Rejected(Reject.CHECK);
        return new Advice(basis.verdict(), basis.ids(), card.id(), card.title(), angle.focus(),
                angle.exercise(), question, scene, check);
    }

    private String grammar(ReviewInput input, String value) {
        // Only an exact, canonical skill can introduce non-Chinese characters to a practice sentence.
        if (version != Version.v5) return value;
        return value.replaceAll("(?<![a-zA-Z0-9])" + Pattern.quote(input.skill()) + "(?![a-zA-Z0-9])", "目标技能");
    }

    private String sentence(ReviewInput input, JsonNode text, Reject failure) {
        if (!text.isTextual()) throw new Rejected(Reject.FORMAT);
        String value = text.textValue().strip().replace(',', '，');
        if (version == Version.v5) value = value.replace("；", "，").replace("。", "，").replaceFirst("，$", "");
        if (!value.endsWith("。")) value += "。";
        if (!SENTENCE.matcher(grammar(input, value)).matches()) throw new Rejected(failure);
        if (value.length() > 90) throw new Rejected(failure);
        return value;
    }
}
