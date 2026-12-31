package com.jobfit.review;

import java.util.HashSet;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

import static org.junit.jupiter.api.Assertions.*;

class ReviewVersionTest {
    @Test void allRegisteredMaterialsCanBeVerifiedAndOnlyReleaseVersionsCanServe() {
        var hashes = new HashSet<String>();
        for (var version : ReviewPrompt.Version.values()) {
            assertTrue(hashes.add(new ReviewPrompt(version).digest));
        }
        var env = new MockEnvironment();
        assertEquals(ReviewPrompt.Version.analysis10, ReviewPrompt.serving(env).version);
        for (String name : List.of("analysis6", "analysis7", "analysis10")) {
            var expected = new ReviewPrompt(ReviewPrompt.Version.valueOf(name));
            var chosen = ReviewPrompt.serving(env.withProperty("JOBFIT_AI_PROMPT", name)
                    .withProperty("JOBFIT_AI_PROMPT_DIGEST", expected.digest));
            assertEquals(expected.digest, chosen.digest);
            assertEquals(8, chosen.version.itemLimit());
            env.setProperty("JOBFIT_AI_PROMPT_DIGEST", "f".repeat(64));
            assertThrows(IllegalStateException.class, () -> ReviewPrompt.serving(env));
        }
        for (String name : List.of("", " analysis6", "analysis3NoNotes", "analysis5", "analysis8", "analysis9",
                "analysis99", "../analysis7")) {
            var invalid = new MockEnvironment().withProperty("JOBFIT_AI_PROMPT", name);
            assertThrows(IllegalStateException.class, () -> ReviewPrompt.serving(invalid));
        }
    }

    private String checked(ReviewPrompt.Version version, String resume, String status) {
        var input = new ReviewInput(resume, "使用编程助手检查代码。", "description");
        var answer = """
                {"items":[{"job":1,"point":"使用编程助手检查代码。","refs":[1],
                "status":"%s","action":"verify","anchor":""}]}
                """.formatted(status);
        return new ReviewPrompt(version).verify(input, answer).items().getFirst().status();
    }

    private ReviewPrompt.Item plan(String text, String point, ReviewPrompt.Version version) {
        var input = new ReviewInput(text, point, "description");
        var answer = """
                {"items":[{"job":1,"point":"%s","refs":[1],
                "status":"boundary","action":"scope","anchor":""}]}
                """.formatted(point);
        return new ReviewPrompt(version).verify(input, answer).items().getFirst();
    }

    @Test void futureDomainAloneDoesNotEstablishWhichToolButKeepsAliasesAndOtherEvidence() {
        var next = ReviewPrompt.Version.analysis9;
        String intention = "下学期准备学习数据库管理。";
        String point = "负责 PostgreSQL 备份。";
        var broad = plan(intention, point, next);
        assertEquals("missing", broad.status());
        assertEquals("skip", broad.action());
        assertTrue(broad.evidence().isEmpty());
        assertTrue(broad.tip().contains("学习计划"));
        assertEquals("boundary", plan(intention, point, ReviewPrompt.Version.analysis7).status());
        for (var cv : List.of("计划学习 Postgres 的日常管理。", intention + "\n在看 PostgreSQL 手册。",
                "我维护过备份脚本，准备学习数据库管理。", "打算学习数据库管理，但我维护过备份脚本。",
                "备份由队友负责。", "我没有做过备份。")) {
            assertEquals(1, plan(cv, point, next).evidence().size(), cv);
        }
        for (var role : List.of("学习数据库管理。", "熟悉 PostgreSQL 或 MySQL。", "能做备份或 PostgreSQL 优化。",
                "熟悉 PostgreSQL 等数据库。")) {
            assertEquals("boundary", plan(intention, role, next).status(), role);
        }
        assertEquals("boundary", plan("准备学习 K8s 的集群管理。", "熟悉 Kubernetes。", next).status());
    }

    @Test void onlyTheProductIsMentionedButASeparateToolClueMustNotBeErased() {
        var latest = ReviewPrompt.Version.analysis10;
        String role = "使用智能编程工具辅助开发。";
        String feature = "我为资料平台搭建了智能检索服务。";
        var miss = plan(feature, role, latest);
        assertEquals("missing", miss.status());
        assertTrue(miss.evidence().isEmpty());
        assertTrue(miss.tip().contains("编程工具"));
        assertEquals("boundary", plan(feature, role, ReviewPrompt.Version.analysis9).status());
        assertEquals("boundary", plan(feature, "开发智能检索应用。", latest).status());
        assertEquals("boundary", plan(feature + "\n我准备学习使用 Cursor。", role, latest).status());
        assertEquals("boundary", plan("同事使用 AI 编程助手实现了智能检索功能。", role, latest).status());
        assertEquals("boundary", plan("我计划借助 AI 编程助手检查代码。", role, latest).status());
        assertEquals("missing", plan("我集成了大模型对话功能。", "使用 AI 编程助手。", latest).status());
    }

    @Test void aSpecificEditCanSupportButNeverUpgradeTheDecision() {
        String experience = "本人借助编程助手检查了导出模块的代码。";
        var v7 = ReviewPrompt.Version.analysis7;
        assertEquals("related", checked(ReviewPrompt.Version.analysis6, experience, "direct"));
        assertEquals("direct", checked(v7, experience, "direct"));
        assertEquals("related", checked(v7, experience, "related"));
        assertEquals("related", checked(v7, "我了解编程助手。", "direct"));
        for (String cv : List.of("我目前没有检查代码。", "我未补全脚本。", "我准备检查登录模块的代码。",
                "我们团队检查了脚本。", "我请同事审查了导出函数。", "我计划调试脚本。")) {
            assertEquals("boundary", checked(v7, cv, "direct"), cv);
        }
    }
}
