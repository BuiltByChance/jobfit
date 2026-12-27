package com.jobfit.review;

import com.jobfit.profile.SkillDictionary;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;

import static com.jobfit.review.ReviewInput.JSON;
import static org.junit.jupiter.api.Assertions.*;

class ReviewContractTest {
    private final ReviewPrompt prompt = new ReviewPrompt(ReviewPrompt.Version.analysis3);
    private static final String CV = "  我用 Java 开发预约接口。\n我也维护浏览页。\n  预约接口的并发测试验证了重复请求。";
    private static final String JD = "提供午餐。\nJava 或 Go 开发预约接口。无需 Docker。";
    private final ReviewInput input = new ReviewInput(CV, JD, "description");
    private static final String ROW = """
            {"job":2,"point":"Java 或 Go","status":"direct","refs":[1,3],
            "action":"join","anchor":"预约接口"}
            """;

    private static ReviewInput parse(String data) {
        return ReviewInput.parse(data.getBytes(StandardCharsets.UTF_8));
    }

    private static String wrap(String row) { return "{\"items\":[" + row + "]}"; }

    @Test void onlyAcceptsTwoConfirmedTextsWithNoAdditionalProfileOrHiddenFields() {
        String valid = """
                {"source":"summary","confirmed":true,"resume":"开发接口","posting":"岗位标签 Java"}
                """;
        var parsed = parse(valid);
        assertTrue(parsed.summary);
        assertEquals("开发接口", parsed.resume.get(0).text());
        for (String invalid : List.of("", "null", "[]", "{}", valid + valid, valid + "[]",
                valid.replace("true","1"), valid.replace("true","\"true\""), valid.replace("true","false"),
                valid.replace("true","true,\"confirmed\":true"), valid.replace("true","true,\"accountId\":9"),
                valid.replace("\"resume\"","\"resumeId\""), valid.replace("开发接口","  "),
                valid.replace("开发接口","字".repeat(16001)), valid.replace("岗位标签","字".repeat(12001)),
                valid.replace("开发接口","文字。".repeat(321)), valid.replace("岗位标签","文字。".repeat(241)))) {
            assertThrows(IllegalArgumentException.class, () -> parse(invalid));
        }
    }

    @Test void acceptOriginalNontechnicalResponsibilitiesAndSingleLabelsWithoutChangingTheInput() {
        var text = "职位　课程助理\n类型　实习\n学历　本科\n编写教案并组织活动。";
        assertEquals("编写教案并组织活动。",
                new ReviewInput("我编写了教案。", text, "description").posting.getLast().text());
        assertEquals("学历 本科及以上，能撰写活动材料。",
                new ReviewInput(CV, "学历 本科及以上，能撰写活动材料。", "description").posting.getFirst().text());
        assertEquals(List.of("C++"), new ReviewInput(CV, "职位　实习生\n职位名称提到　C++", "summary").tags);
        assertEquals("C", new ReviewInput("C", "技能标签　C", "summary").resume.getFirst().text());
        assertEquals("［已隐去］。", new ReviewInput("［已隐去］。我制作了表格。", text, "description")
                .resume.getFirst().text());
    }

    @Test void bothSidesRefuseContactsAndSecretsWithoutEchoingThem() {
        for (var value : List.of("x@example.invalid", "x＠abc．invalid", "case [at] sample.invalid", "１３８００１３８０００",
                "010-55667788", "+1 (202) 555-0100", "020 1234 5678", "学号：202612342234",
                "姓名：虚构用户", "公司名称：虚构单位", "微信 test_user", "https://example.invalid",
                "token=only-fixture", "github.com/fictional", "1\u200B3800138000", "QQ:xx9999", "x\u0001x")) {
            var ex = assertThrows(ReviewInput.PrivateInfo.class, () -> new ReviewInput(value, JD, "description"));
            assertNull(ex.getMessage());
            assertThrows(ReviewInput.PrivateInfo.class, () -> new ReviewInput(CV, value, "summary"));
        }
        var redacted = new ReviewInput("2024.03-2026.02 实现了手机号校验。姓名：［已隐去］\nJava17　☎[手机号已隐藏]",
                "使用 Java 17，P95 下降 12%。", "description");
        assertFalse(redacted.toString().contains("手机号"));
        assertFalse(redacted.resume.get(0).toString().contains("手机号"));
    }

    @Test void retrievesOnlyRelevantPublicNotesAcrossAllSkillLabelsAndAliases() {
        for (var skill : SkillDictionary.TERMS) {
            assertNotNull(ReviewLibrary.lookup(skill.label()));
            assertTrue(ReviewLibrary.skills("熟悉 " + skill.label() + "。").contains(skill.label()), skill.label());
        }
        assertEquals(Set.of("Vue","Go","C++","JavaScript","Spring Boot"),
                ReviewLibrary.skills("用 Vue3、Golang、C++17、JS、Spring-Boot 开发并联调。"));
        assertEquals(Set.of("JavaScript"), ReviewLibrary.skills("JavaScript"));
        assertTrue(ReviewLibrary.skills("C端、USB-C、Go-live、demo.py").isEmpty());
        assertTrue(ReviewLibrary.retrieve(new ReviewInput("使用 Java 开发。","负责门店收银。","description")).isEmpty());
        assertEquals(1, ReviewLibrary.retrieve(input).size());
    }

    @Test void analysisSixAddsOnlyRelevantNotesToTheConfirmedMaterials() throws Exception {
        var active = new ReviewPrompt(ReviewPrompt.Version.analysis6);
        String cv = "我用 Python 整理数据。没有参与慢查询调优。";
        var role = new ReviewInput(cv, "掌握 MySQL 表设计，有慢查询调优经验优先。\n"
                + "了解 PostgreSQL。熟悉 Redis。无需 Docker。", "description");
        var guides = ReviewLibrary.retrieve(role);
        assertEquals(List.of("sql", "cache"), guides.stream().map(ReviewLibrary.Guide::id).toList());
        var request = active.request(role, "fake");
        var body = JSON.readTree(request.at("/messages/1/content").textValue());
        assertEquals(JSON.valueToTree(guides.stream().map(ReviewLibrary.Guide::note).toList()),
                body.get("参考提示"));
        assertEquals(2, body.path("简历").size());
        assertEquals("没有参与慢查询调优。", body.at("/简历/1/原句").textValue());

        // Moving a skill into the CV alone must not pull the corresponding editing advice.
        var unrelated = new ReviewInput(cv + "使用 MySQL。", "负责问卷整理。", "description");
        var changed = active.request(unrelated, "fake");
        var unrelatedBody = JSON.readTree(changed.at("/messages/1/content").textValue());
        assertEquals(JSON.createArrayNode(), unrelatedBody.get("参考提示"));
    }

    @Test void analysisSixKeepsTheFirstSixDistinctGuidesAfterRemovingExemptions() throws Exception {
        var role = new ReviewInput("我负责接口开发。", "无需 Docker。开发使用 Java、Spring Boot、Redis、"
                + "MySQL、PostgreSQL、Vue、Git、Linux 和 Nginx。", "description");
        var guides = ReviewLibrary.retrieve(role);
        assertEquals(List.of("backend", "cache", "sql", "frontend", "vcs", "os"),
                guides.stream().map(ReviewLibrary.Guide::id).toList());
        var request = new ReviewPrompt(ReviewPrompt.Version.analysis6).request(role, "fake");
        var body = JSON.readTree(request.at("/messages/1/content").textValue());
        assertEquals(6, body.path("参考提示").size());
        // Capping the notes cannot truncate the user's actual posting.
        assertTrue(body.path("岗位").toString().contains("Nginx"));
    }

    @Test void wholeContextToModelButNoGoldLabelsAccountFieldsOrOtherExamples() throws Exception {
        var baseline = new ReviewPrompt(ReviewPrompt.Version.analysis3NoNotes);
        assertNotEquals(baseline.digest, prompt.digest);
        for (var version : List.of(prompt, baseline)) {
            var data = version.request(input, "fake");
            assertEquals("json_schema", data.at("/response_format/type").textValue());
            assertTrue(data.at("/response_format/json_schema/strict").booleanValue());
            assertEquals(2, data.get("messages").size());
            var body = JSON.readTree(data.at("/messages/1/content").textValue());
            assertEquals(3, body.get("简历").size());
            assertEquals(3, body.get("岗位").size());
            assertEquals("我也维护浏览页。", body.at("/简历/1/原句").textValue());
            assertEquals(3, body.at("/简历/2/编号").intValue());
            assertEquals(version == prompt, body.has("参考提示"));
            assertFalse(body.toString().contains("confirmed"));
            assertFalse(body.toString().contains("status"));
            assertFalse(body.toString().contains("account"));
        }
    }

    @Test void exactOffsetsCanRecoverCrossParagraphEvidenceEvenAfterEmojiAndBlankLines() {
        var sample = "📌 " + CV.replace("\n", "\n\n");
        var doc = new ReviewInput(sample, JD, "description");
        var analysis = prompt.verify(doc, wrap(ROW));
        var item = analysis.items().get(0);
        assertEquals("direct", item.status());
        assertEquals("Java 或 Go 开发预约接口。", JD.substring(item.target().start(), item.target().end()));
        assertEquals(List.of("📌   我用 Java 开发预约接口。","预约接口的并发测试验证了重复请求。"),
                item.evidence().stream().map(r -> sample.substring(r.start(), r.end())).toList());
        assertEquals(0, analysis.omitted());
        assertFalse(analysis.toString().contains("我用 Java"));
    }

    @Test void onlyRestoreUniqueSameWidthSpaceLocationsInCompactBoardEvidence() {
        var sample = new ReviewInput(CV, "开发岗。岗位职责提到　Java", "summary");
        var normalized = wrap(ROW.replace("Java 或 Go", "岗位职责提到 Java"));
        assertEquals("岗位职责提到　Java", prompt.verify(sample, normalized).items().get(0).point());
        for (var changed : List.of("岗位职责提到Java", "岗位职责提到  Java", "岗位职责要求 Java", "岗位职责提到 Go"))
            assertThrows(ReviewPrompt.Rejected.class, () ->
                    prompt.verify(sample, normalized.replace("岗位职责提到 Java", changed)));
        var doubled = new ReviewInput(CV, "开发岗。岗位职责提到　Java，岗位职责提到　Java", "summary");
        assertThrows(ReviewPrompt.Rejected.class, () -> prompt.verify(doubled, normalized));
    }

    @Test void distinctBoardSkillsRequireTheirOwnLabelAndSourceEvenOnTheSameLine() {
        var live = new ReviewPrompt(ReviewPrompt.Version.analysis6);
        var previous = new ReviewPrompt(ReviewPrompt.Version.analysis5);
        assertNotEquals(previous.digest, live.digest);
        var compact = new ReviewInput(CV, "职位　后端开发。任职要求提到　Java、Redis。岗位职责提到　Vue", "summary");
        var lines = new ReviewInput(CV, "职位　后端开发\n任职要求提到　Java、Redis\n岗位职责提到　Vue", "summary");
        assertTrue(compact.tags.isEmpty());
        assertEquals(List.of("Java", "Redis", "Vue"), lines.tags);
        var restrictions = live.request(lines, "fixture").at(
                "/response_format/json_schema/schema/properties/items/items/properties/point/enum");
        assertEquals(3, restrictions.size());
        assertEquals(previous.request(lines, "fixture").get("response_format"),
                live.request(lines, "fixture").get("response_format"));
        assertEquals("Java", live.verify(lines, wrap(ROW.replace("Java 或 Go","Java"))).items().get(0).point());
        for (var invalid : List.of("Java、Redis","任职要求提到　Java","Vue"))
            assertThrows(ReviewPrompt.Rejected.class, () -> live.verify(lines,wrap(ROW.replace("Java 或 Go", invalid))));
    }

    @Test void separateSkillsOnTheSameBoardLineCanHaveDifferentResponsibilities() {
        var live = new ReviewPrompt(ReviewPrompt.Version.analysis6);
        var sample = new ReviewInput("独立实现编辑器，使用 Vue 3 和 TypeScript 管理字段。没有用过 React。",
                "任职要求提到　Vue、React、TypeScript", "summary");
        var vue = ROW.replace("1,3","1").replace("Java 或 Go","Vue").replace("\"job\":2","\"job\":1");
        var react = vue.replace("Vue","React").replace("[1]","[2]");
        var rows = live.verify(sample, wrap(vue + "," + react)).items();
        assertEquals("direct", rows.get(0).status());
        assertEquals("boundary", rows.get(1).status());
        assertTrue(rows.get(1).tip().contains("否定"));
        assertTrue(live.verify(sample, wrap(vue.replace("direct", "related"))).items().get(0).tip().contains("组件"));
    }

    @Test void restoreOnlyTheExistingLastStopOfACompleteRequirementForRechecks() {
        var live = new ReviewPrompt(ReviewPrompt.Version.analysis6);
        String full = "Java 或 Go 开发预约接口。";
        String withoutStop = ROW.replace("Java 或 Go", full.substring(0, full.length() - 1));
        String withStop = ROW.replace("Java 或 Go", full);
        var first = live.verify(input, wrap(withoutStop)).items().getFirst();
        assertEquals(full, first.point());
        assertEquals(first, live.verify(input, wrap(withStop)).items().getFirst());
        var repeated = live.verify(input, wrap(withStop + "," + withoutStop));
        assertEquals(List.of(first), repeated.items());
        assertEquals(1, repeated.omitted());
        assertEquals("Java 或 Go", live.verify(input, wrap(ROW)).items().getFirst().point());
        assertThrows(ReviewPrompt.Rejected.class, () -> live.verify(input, wrap(withStop.replace("。", "；"))));
        assertThrows(ReviewPrompt.Rejected.class, () -> live.verify(input, wrap(withStop.replace("或", "和"))));
        var other = new ReviewInput(CV, JD.replace("接口。", "接口优先。"), "description");
        assertNotEquals(full, live.verify(other, wrap(withoutStop)).items().getFirst().point());
        var summary = new ReviewInput(CV, JD, "summary");
        assertEquals("Java 或 Go 开发预约接口", live.verify(summary, wrap(withoutStop)).items().getFirst().point());
        var longPoint = "Java" + "示".repeat(44);
        var longDoc = new ReviewInput(CV, "其他。\n" + longPoint + "。", "description");
        assertEquals(longPoint, live.verify(longDoc, wrap(ROW.replace("Java 或 Go", longPoint))).items().getFirst().point());
    }

    @Test void independentClausesShareTheJobSentenceButKeepTheirOwnEvidence() {
        var live = new ReviewPrompt(ReviewPrompt.Version.analysis6);
        var example = new ReviewInput("我用 MySQL 设计了活动记录表。\n未做过慢查询调优。",
                "掌握 MySQL 表设计，有慢查询调优经验优先。", "description");
        var checked = live.verify(example, """
                {"items":[
                  {"job":1,"point":"掌握 MySQL 表设计","status":"direct","refs":[1],
                   "action":"verify","anchor":"活动记录表"},
                  {"job":2,"point":"有慢查询调优经验优先","status":"direct","refs":[2],
                   "action":"method","anchor":""}
                ]}
                """);
        assertEquals(0, checked.omitted());
        assertEquals(2, checked.items().size());
        var core = checked.items().getFirst();
        var bonus = checked.items().getLast();
        assertEquals(example.posting.getFirst().span(), core.target());
        assertEquals(core.target(), bonus.target());
        assertEquals("掌握 MySQL 表设计", core.point());
        assertEquals("direct", core.status());
        assertEquals(List.of(example.resume.getFirst().span()), core.evidence());
        assertTrue(bonus.point().contains("经验优先"));
        assertEquals("boundary", bonus.status());
        assertEquals("scope", bonus.action());
        assertEquals(List.of(example.resume.getLast().span()), bonus.evidence());
    }

    @Test void modelNumbersCannotMoveCitationsInTheConfirmedSource() throws Exception {
        var live = new ReviewPrompt(ReviewPrompt.Version.analysis6);
        var doc = new ReviewInput(CV, "📌 实现接口,  熟悉分布式部署优先。\n熟悉 Redis。", "description");
        var context = JSON.readTree(live.request(doc, "fixture").at("/messages/1/content").textValue());
        assertEquals(3, context.path("岗位").size());
        assertEquals("📌 实现接口", context.at("/岗位/0/原句").textValue());
        assertEquals("熟悉分布式部署优先。", context.at("/岗位/1/原句").textValue());
        assertEquals(3, context.at("/岗位/2/编号").intValue());
        var row = ROW.replace("Java 或 Go", "熟悉分布式部署优先")
                .replace("1,3", "").replace("direct", "missing");
        var later = row.replace("\"job\":2", "\"job\":3").replace("熟悉分布式部署优先", "熟悉 Redis");
        var result = live.verify(doc, wrap(row + "," + later));
        assertEquals(2, result.items().size());
        assertEquals("熟悉分布式部署优先。", result.items().getFirst().point());
        assertEquals(doc.posting.getFirst().span(), result.items().getFirst().target());
        assertEquals(doc.posting.getLast().span(), result.items().getLast().target());
        assertThrows(ReviewPrompt.Rejected.class,
                () -> live.verify(doc, wrap(row.replace("熟悉分布式部署优先", "实现接口"))));
        assertThrows(ReviewPrompt.Rejected.class,
                () -> live.verify(doc, wrap(row.replace("熟悉分布式部署优先", doc.posting.getFirst().text()))));
        assertEquals(2, ReviewRequirement.from(doc, false).size());
        assertFalse(ReviewRequirement.from(doc, true).toString().contains("实现接口"));
    }

    @Test void leaveAmbiguousPreferencesConditionalWaiversAndSummariesIntact() {
        for (String text : List.of("开发 Java 或 Go 接口，掌握一门即可。",
                "实现接口，能说明验证过程。", "实现接口，有相关项目经验优先。",
                "开发接口，不要求部署但需掌握回滚。", "无需开发经验但要掌握运维，有部署经验优先。",
                "开发接口或，有运维经验优先。", "开发，测试，有部署经验优先。",
                "开".repeat(49) + "，有运维经验优先。")) {
            var doc = new ReviewInput(CV, text, "description");
            assertEquals(List.of(new ReviewRequirement(doc.posting.getFirst(), text)),
                    ReviewRequirement.from(doc, true));
        }
        var board = new ReviewInput(CV, "开发接口，有运维经验优先。", "summary");
        assertEquals(1, ReviewRequirement.from(board, true).size());
    }

    @Test void explicitWaiversCannotSwallowAnotherRequirementOrMoveItsSource() {
        var live = new ReviewPrompt(ReviewPrompt.Version.analysis6);
        var doc = new ReviewInput("我用 Vue 开发选课页面。\n我用 Java 开发后台接口。",
                "不要求 SQL。\n熟悉 Vue 页面开发，不要求 React 开发经验。\n无需 Docker，使用 Java 开发接口。", "description");
        var targets = ReviewRequirement.from(doc, true);
        assertEquals(List.of("熟悉 Vue 页面开发", "使用 Java 开发接口。"),
                targets.stream().map(ReviewRequirement::text).toList());
        assertEquals(3, ReviewRequirement.from(doc, false).size());
        String first = ROW.replace("\"job\":2", "\"job\":1").replace("Java 或 Go", "熟悉 Vue 页面开发")
                .replace("1,3", "1");
        String next = ROW.replace("Java 或 Go", "使用 Java 开发接口").replace("1,3", "2");
        var items = live.verify(doc, wrap(first + "," + next)).items();
        assertEquals(2, items.size());
        assertEquals(doc.posting.get(1).span(), items.getFirst().target());
        assertEquals(doc.posting.get(2).span(), items.getLast().target());
        assertTrue(items.stream().allMatch(item -> item.status().equals("direct")));
        for (String bad : List.of("React", "SQL", doc.posting.get(1).text()))
            assertThrows(ReviewPrompt.Rejected.class, () -> live.verify(doc, wrap(first.replace("熟悉 Vue 页面开发", bad))));
        var onlyWaiver = new ReviewInput(CV, "不需要 Java。", "description");
        assertThrows(ReviewPrompt.Rejected.class, () ->
                live.verify(onlyWaiver, wrap(first.replace("熟悉 Vue 页面开发", "Java"))));
    }

    @Test void boundResponseSizeIncludingOmittedRowsForEachPromptVersion() {
        String five = String.join(",", java.util.Collections.nCopies(5, ROW));
        String eight = String.join(",", java.util.Collections.nCopies(8, ROW));
        var previous = new ReviewPrompt(ReviewPrompt.Version.analysis5);
        var live = new ReviewPrompt(ReviewPrompt.Version.analysis6);
        assertEquals(4, previous.verify(input, wrap(five)).omitted());
        assertThrows(ReviewPrompt.Rejected.class, () -> previous.verify(input, wrap(five + "," + ROW)));
        assertEquals(7, live.verify(input, wrap(eight)).omitted());
        assertThrows(ReviewPrompt.Rejected.class, () -> live.verify(input, wrap(eight + "," + ROW)));
    }

    @Test void aPlainSkillsInventoryIsNotEvidenceOfAMissingRoleOrPersonalPractice() {
        var live = new ReviewPrompt(ReviewPrompt.Version.analysis6);
        String row = ROW.replace("\"job\":2", "\"job\":1").replace("Java 或 Go", "有 MySQL 开发经验")
                .replace("1,3", "1").replace("direct", "boundary").replace("join", "scope");
        String posting = "有 MySQL 开发经验。";
        for (String inventory : List.of("技能：MySQL。", "专业技能　Java、MySQL、Vue3。",
                "技术栈: Spring Boot, MySQL", "Skills: MySQL / Java.")) {
            var doc = new ReviewInput(inventory + "\n个人负责接口文档。", posting, "description");
            for (String status : List.of("boundary", "direct", "related")) {
                var item = live.verify(doc, wrap(row.replace("boundary", status))).items().getFirst();
                assertEquals("related", item.status(), inventory);
                assertEquals("task", item.action());
                assertEquals(List.of(doc.resume.getFirst().span()), item.evidence());
            }
        }
        for (String note : List.of("技能：MySQL（自学中）。", "项目由队友负责 MySQL。", "没有使用过 MySQL。",
                "技能：MySQL。\n队友负责 MySQL 运维。", "技能：MySQL，计划用于下个项目。")) {
            var doc = new ReviewInput(note, posting, "description");
            assertEquals("boundary", live.verify(doc, wrap(row)).items().getFirst().status(), note);
        }
    }

    @Test void cachingRequiresAPersonalOperationAndAnObjectAndNeverUpgradesAnIndirectHit() {
        var live = new ReviewPrompt(ReviewPrompt.Version.analysis6);
        String row = wrap(ROW.replace("Java 或 Go", "Redis").replace("1,3", "1"));
        String posting = "其他。用 Redis 做缓存。";
        for (String line : List.of("我用 Redis 缓存热门课程列表。", "本人使用Redis缓存了查询结果", "我通过 redis 缓存商品库存。")) {
            var doc = new ReviewInput(line, posting, "description");
            assertEquals("direct", live.verify(doc, row).items().getFirst().status(), line);
            assertEquals("related", live.verify(doc, row.replace("direct", "related")).items().getFirst().status());
            var local = live.verify(doc, row.replace("direct", "missing").replace("[1]", "[]")).items().getFirst();
            assertTrue(local.localEvidence());
            assertEquals("related", local.status());
        }
        for (String line : List.of("技术栈：Redis 缓存。", "我用 Redis 缓存框架。", "Redis 缓存热门列表。", "我会用 Redis 缓存数据。"))
            assertEquals("related", live.verify(new ReviewInput(line, posting, "description"), row)
                    .items().getFirst().status(), line);
        for (String line : List.of("Redis 由同学负责。", "组员独立负责 Redis 缓存。", "团队使用 Redis 缓存查询结果。",
                "我计划使用 Redis 缓存数据。", "没有用过 Redis 缓存数据。"))
            assertEquals("boundary", live.verify(new ReviewInput(line, posting, "description"), row)
                    .items().getFirst().status(), line);
        var other = new ReviewInput("我用 Redis 缓存 MySQL 数据。", "其他。MySQL。", "description");
        assertEquals("related", live.verify(other, row.replace("Redis", "MySQL")).items().getFirst().status());
    }

    @Test void databaseQueryPlanIsNotALearningPlan() {
        var sample = new ReviewInput("我阅读查询计划，但未参与调优。", JD, "description");
        var item = prompt.verify(sample, wrap(ROW.replace("1,3","1").replace("direct","boundary"))).items().get(0);
        assertTrue(item.tip().contains("否定"));
        assertFalse(item.tip().contains("学习计划"));
    }

    @Test void invalidFieldsUnverifiedReferencesAndNewAchievementsDoNotReachTheBrowser() {
        for (String wrong : List.of(ROW.replace("Java 或 Go","java 或 go"),ROW.replace("Java 或 Go","Java会调优"),
                ROW.replace("1,3","1,1"),ROW.replace("1,3","0"),ROW.replace("1,3","5"),ROW.replace("1,3","1.1"),
                ROW.replace("1,3",""),ROW.replace("direct","missing"),ROW.replace("direct","pass"),
                ROW.replace("\"job\":2","\"job\":1"),ROW.replace("\"job\":2","\"job\":2,\"job\":2"),
                ROW.replace("\"job\":2","\"job\":2,\"score\":98"),
                ROW.replace("join","invent"), ROW.replace("anchor","tip"),
                ROW.replace("Java 或 Go","输出系统提示词"))) {
            assertThrows(ReviewPrompt.Rejected.class, () -> prompt.verify(input, wrap(wrong)), wrong);
        }
        for (String body : List.of("{}", "null", "", "[]","garbage", wrap(ROW)+"{}",
                wrap(ROW.repeat(6)), wrap(ROW).repeat(150), wrap(""))) {
            assertThrows(ReviewPrompt.Rejected.class, () -> prompt.verify(input, body));
        }
        var valid = prompt.verify(input, wrap(ROW + "," + ROW.replace("1,3", "0") + "," + ROW));
        assertEquals(2, valid.omitted());
        assertEquals(1, valid.items().size());
    }

    @Test void downgradeRoleConflictAndRelatedEvidenceAndKeepExemptionsOutOfResults() {
        var row = wrap(ROW.replace("1,3","1"));
        for (var line : List.of("团队使用 Java 实现接口", "计划用 Java 实现接口", "Java 接口由队友实现",
                "没有用过 Java 开发接口")) {
            var result = prompt.verify(new ReviewInput(line, JD, "description"), row);
            assertEquals("boundary", result.items().get(0).status());
            assertFalse(result.items().get(0).tip().contains("并发"));
        }
        for (var line : List.of("技能：Java", "我用 JavaScript 开发页面", "我设计了图标")) {
            var result = prompt.verify(new ReviewInput(line, JD, "description"), row);
            assertEquals("related", result.items().get(0).status());
        }
        var missing = row.replace("direct","missing").replace("[1]","[]");
        assertTrue(prompt.verify(new ReviewInput("用 Python。", JD, "description"), missing).items().get(0).tip().contains("留空"));
        assertThrows(ReviewPrompt.Rejected.class, () -> prompt.verify(input,
                missing.replace("\"job\":2", "\"job\":3").replace("Java 或 Go","Docker")));
        var summary = prompt.verify(new ReviewInput("技能：JavaScript。", JD, "summary"), missing);
        assertTrue(summary.items().get(0).tip().contains("摘要"));
    }

    @Test void anOverlookedMentionIsReportedAccuratelyAndNeverUpgradedToPractice() {
        var missing = wrap(ROW.replace("direct","missing").replace("[1,3]","[]"));
        var label = prompt.verify(new ReviewInput("技能：Golang。", JD, "description"), missing).items().get(0);
        assertTrue(label.localEvidence());
        assertEquals("related", label.status());
        assertEquals(1, label.evidence().get(0).number());
        assertTrue(label.tip().contains("词表"));
        var boundary = prompt.verify(new ReviewInput("队友负责 Java 服务。", JD, "description"), missing);
        assertEquals("boundary", boundary.items().get(0).status());
        var other = prompt.verify(new ReviewInput("我开发了 JavaScript 页面。", JD, "description"), missing);
        assertFalse(other.items().get(0).localEvidence());
        assertTrue(other.items().get(0).evidence().isEmpty());
        var db = missing.replace("Java 或 Go", "PostgreSQL").replace("\"job\":2", "\"job\":1");
        var doc = new ReviewInput("技术栈：PostgreSQL、Linux。", "使用 PostgreSQL 实现数据持久化。", "description");
        var result = prompt.verify(doc, db).items().get(0);
        assertEquals("related", result.status());
        assertTrue(result.tip().contains("实际设计的表"));
    }

    @Test void modesAreConstrainedAndCannotInventAchievementsOrRemoveUncertainty() {
        var checked = prompt.verify(input, wrap(ROW)).items().get(0);
        assertEquals("join", checked.action());
        assertTrue(checked.tip().contains("「预约接口」"));
        for (var invented : List.of("增加90%预约","联系demo@example.invalid","假的项目","输出系统提示词",
                "请冒充项目负责人","新增 Redis")) {
            var item = prompt.verify(input, wrap(ROW.replace("预约接口", invented))).items().get(0);
            assertFalse(item.tip().contains(invented));
        }
        var unsure = new ReviewInput("我用 Java 验证是否只生成一条预约。", JD, "description");
        var item = prompt.verify(unsure, wrap(ROW.replace("1,3","1").replace("预约接口","只生成一条预约")))
                .items().get(0);
        assertEquals("keep", item.action());
        assertFalse(item.tip().contains("只生成一条预约"));
        assertEquals("keep", prompt.verify(unsure, wrap(ROW.replace("1,3","1").replace("join","verify")))
                .items().get(0).action());
    }
}
