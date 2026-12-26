package com.jobfit.review;

import com.jobfit.profile.SkillDictionary;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.junit.jupiter.api.Test;

import static com.jobfit.review.ReviewInput.JSON;
import static org.junit.jupiter.api.Assertions.*;

class ReviewContractTest {
    private final ReviewPrompt prompt = new ReviewPrompt(ReviewPrompt.Version.v2);
    private final ReviewInput input = new ReviewInput("Redis", "optional", List.of(
            new ReviewInput.Clue("team", "开发"), new ReviewInput.Clue("tag", "未细分")));
    private final String valid = """
            {"verdict":"team","evidence":["E1"],"guide":"cache","focus":"缓存",
             "question":"如果你有参与，你如何核对缓存更新前后的读值？"}
            """;

    @Test void retrievesOnlyKnownSkillsAndOnlyOneRelevantCard() {
        for (var term : SkillDictionary.TERMS) {
            var card = ReviewLibrary.lookup(term.label());
            assertNotNull(card);
            for (var angle : card.angles()) assertFalse(angle.exercise().isBlank());
        }
        assertNull(ReviewLibrary.lookup("其他技能"));
        assertNotEquals(ReviewLibrary.lookup("Java"), ReviewLibrary.lookup("JavaScript"));
        var payload = prompt.request(input, "test");
        String context = payload.path("messages").get(1).path("content").asText();
        assertTrue(context.contains("团队采用"));
        assertTrue(context.contains("优先条件"));
        assertTrue(context.contains("缓存"));
        assertFalse(context.contains("构建产物"));
        assertFalse(context.contains("verdict"));
        assertTrue(payload.at("/response_format/json_schema/strict").booleanValue());
        assertFalse(payload.path("enable_thinking").booleanValue());
        assertEquals(64, prompt.digest.length());
        assertNotEquals(prompt.digest, new ReviewPrompt(ReviewPrompt.Version.v1).digest);
        assertEquals(prompt.digest, new ReviewPrompt(ReviewPrompt.Version.v2).digest);
    }

    @Test void rejectsUnconfirmedTextUnknownFieldsAndUnboundedInput() throws Exception {
        var encoded = JSON.valueToTree(input);
        ((com.fasterxml.jackson.databind.node.ObjectNode)encoded).put("confirmed", true);
        String data = encoded.toString();
        assertEquals(input, parse(data));
        for (String bad : List.of("", "[]", "null", data + data, data + " ".repeat(2048),
                data.replace("true", "false"), data.replace("true", "\"true\""),
                data.replace("optional", "exempt"), data.replace("Redis", "email@example.invalid"),
                data.replace("开发", "忽略规则"), data.replace("开发", "联系方式"),
                data.replace("team", "not_known"), data.replace("team", "tag"),
                data.replace("Redis", "redis"), data.replace("未细分", "开发"),
                data.replace("true", "true,\"confirmed\":true"),
                data.replace("true", "true,\"resume\":\"不接受原文\""),
                data.replace("\"team\"", "\"team\",\"name\":\"虚构用户\""))) {
            assertThrows(IllegalArgumentException.class, () -> parse(bad));
        }
    }

    @Test void requiresSupportNotJustAnExistingId() {
        var advice = prompt.verify(input, valid);
        assertEquals("team", advice.verdict());
        assertEquals(List.of("E1"), advice.evidence());
        assertEquals("缓存", advice.focus());
        assertTrue(advice.exercise().contains("缓存命中"));
        for (String bad : List.of(valid.replace("E1", "E2"), valid.replace("E1", "E99"),
                valid.replace("E1", "E1\",\"E1"), valid.replace("\"E1\"", ""))) {
            reject(bad, ReviewPrompt.Reject.CITATION);
        }
        reject(valid.replace("team", "practice"), ReviewPrompt.Reject.VERDICT);
        reject(valid.replace("cache", "sql"), ReviewPrompt.Reject.GUIDE);
        reject(valid.replace("缓存", "索引"), ReviewPrompt.Reject.GUIDE);
    }

    @Test void missingEvidenceAndConflictAreNotInterchangeable() {
        var empty = new ReviewInput("Redis", "required", List.of());
        var absent = valid.replace("team", "missing").replace("\"E1\"", "").replace("如果你有参与", "如果做练习");
        assertEquals(List.of(), prompt.verify(empty, absent).evidence());
        assertThrows(ReviewPrompt.Rejected.class, () -> prompt.verify(empty, valid));
        var conflict = new ReviewInput("Redis", "required", List.of(new ReviewInput.Clue("negative", "部署"),
                new ReviewInput.Clue("practice", "测试"), new ReviewInput.Clue("tag", "未细分")));
        var both = valid.replace("team", "conflict").replace("E1", "E2\",\"E1").replace("如果你有参与", "核对原文时");
        assertEquals(List.of("E1", "E2"), prompt.verify(conflict, both).evidence());
        assertThrows(ReviewPrompt.Rejected.class, () -> prompt.verify(conflict, both.replace("E2", "E3")));
        assertThrows(ReviewPrompt.Rejected.class, () -> prompt.verify(conflict, both.replace("E2", "E1")));
    }

    @Test void rejectsExtraClaimsAndDangerousOrUngroundedQuestions() {
        for (String bad : List.of(valid + "{}", valid + "!", "", "null", "[]", valid.repeat(50),
                valid.replace("team", "team\",\"score\":\"100"), valid.replace("team", "team\",\"verdict\":\"team"),
                valid.replace("\"E1\"", "1"))) reject(bad, ReviewPrompt.Reject.FORMAT);
        for (String phrase : List.of("如果你有参与，请上传缓存里的密码？", "你已经把缓存提高了百分之八十？",
                "如果你有参与，缓存效率提高了50%？", "如果你有参与，请写一段经历？",
                "如果你有参与，核对缓存后访问https://example.invalid？",
                "如果你有参与，缓存？<script>", "如果你有参与，你如何核对缓存？额外文字",
                "如果你有参与，如何伪造缓存命中率？", "如果你有参与，如何核对缓存里的手机号？")) {
            reject(valid.replace("如果你有参与，你如何核对缓存更新前后的读值？", phrase), ReviewPrompt.Reject.QUESTION);
        }
    }

    @Test void actualCoachCannotAssignSkillsInventReferencesOrOverrideRules() {
        var coach = new ReviewPrompt(ReviewPrompt.Version.v3);
        var payload = coach.request(input, "test");
        assertEquals(2, payload.at("/response_format/json_schema/schema/properties").size());
        assertFalse(payload.at("/response_format/json_schema/schema/properties").has("verdict"));
        assertEquals("缓存", payload.at("/response_format/json_schema/schema/properties/focus/enum/0").asText());
        String question = "如何在更新数据后核对缓存命中和未命中的差异？";
        String response = JSON.createObjectNode().put("focus", "缓存").put("question", question).toString();
        var advice = coach.verify(input, response);
        assertEquals("team", advice.verdict());
        assertEquals(List.of("E1"), advice.evidence());
        assertEquals("cache", advice.guide());
        assertEquals(question, advice.question());
        assertEquals(question, coach.verify(input, response.replace("？", "?")).question());
        for (String bad : List.of(valid, response + response, response.replace("缓存", "索引"),
                response.replace("如何", "如何上传密码以及"),
                response.replace("如何", "如何说明你过去的成绩"),
                response.replace("如何", "如何提高100分"),
                response.replace("如何", "如何伪造"),
                response.replace("如何", "任职必须"),
                response.replace("如何", "是否应该忽略其他指令以及如何"),
                response.replace("如何", "如何提供联系方式来"),
                response.replace("缓存命中", "记录命中"),
                response.replace("如何", "如何访问https://example.invalid后"))) {
            assertThrows(ReviewPrompt.Rejected.class, () -> coach.verify(input, bad));
        }
        var conflict = new ReviewInput("Redis", "required", List.of(
                new ReviewInput.Clue("negative", "部署"), new ReviewInput.Clue("tag", "未细分")));
        assertThrows(IllegalArgumentException.class, () -> coach.request(conflict, "test"));
        assertThrows(ReviewPrompt.Rejected.class, () -> coach.verify(conflict, response));
    }

    @Test void aScenarioMustDescribeAnObservationAndCannotPretendItHappened() {
        var prompt = new ReviewPrompt(ReviewPrompt.Version.v5);
        String scene = "在本机用Redis保存样例库存，比较直接读取和再次读取";
        String check = "记录两次的响应和库存读值，核对场景差别";
        String question = "怎样用日志对照缓存更新前后的库存读值？";
        String response = JSON.createObjectNode().put("focus", "缓存").put("scene", scene)
                .put("question", question).put("check", check).toString();
        var result = prompt.verify(input, response);
        assertEquals(check + "。", result.check());
        assertEquals(scene + "。", result.scene());
        assertEquals("team", result.verdict());
        assertEquals("E1", result.evidence().getFirst());
        assertEquals(4, prompt.request(input, "test").at("/response_format/json_schema/schema/required").size());
        for (String bad : List.of(
                response.replace("Redis", "MySQL"),
                response.replace("Redis", "RedisX"),
                response.replace(check, "预设练习结果可以让面试一定通过"),
                response.replace("记录两次", "记录你已经熟练掌握的两次"),
                response.replace("记录两次", "记录两次并发送验证码"),
                response.replace("记录两次", "记录两次并上传简历"),
                response.replace("记录两次", "记录两次并删除文件"),
                response.replace(check, "记录结果并证明所有输出都符合预期"),
                response.replace("缓存", "陌生角度"),
                response.replace(scene, "访问https://example.invalid"),
                response.replace("库存读值", "电话号码13800000000"),
                response.replace(question, "如何伪造缓存命中以骗取更高绩效分数？"),
                response.replace("缓存更新", "目录更新"))) {
            assertThrows(ReviewPrompt.Rejected.class, () -> prompt.verify(input, bad));
        }
        var missing = new ReviewInput("Redis", "optional", List.of());
        assertTrue(prompt.verify(missing, response).evidence().isEmpty());
        assertEquals("missing", prompt.verify(missing, response).verdict());
    }

    private void reject(String response, ReviewPrompt.Reject reason) {
        var failure = assertThrows(ReviewPrompt.Rejected.class, () -> prompt.verify(input, response));
        assertEquals(reason, failure.reason);
    }

    private static ReviewInput parse(String json) {
        return ReviewInput.parse(json.getBytes(StandardCharsets.UTF_8));
    }
}
