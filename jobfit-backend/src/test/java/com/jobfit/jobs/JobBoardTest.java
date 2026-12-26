package com.jobfit.jobs;

import com.jobfit.ApiTest;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@org.springframework.test.context.jdbc.Sql(statements = "DELETE FROM job_posting WHERE is_sample = TRUE")
class JobBoardTest extends ApiTest {
    private static final String URL = "https://careers.example.org/item/A1";
    private static final long JAVA = JobBoard.key(URL);
    private static final long VUE = JobBoard.key(URL + "b");
    private static final long NONE = JobBoard.key(URL + "c");
    private static final String FILE = """
        {"format":"jobfit-board-v1","batch":"00000000000000000001","asOf":"2026-12-27","count":3}
        {"id":%d,"title":"Java 研发实习","company":"示例甲","category":"后端","cities":["广州","深圳"],"jobType":"实习","education":"本科","requiredTags":["Java","Go"],"dutyTags":["Java"],"titleTags":["Java"],"url":"%s","observed":"2026-12-25","deadline":null}
        {"id":%d,"title":"客户端开发","company":"示例乙","category":"客户端","cities":[],"jobType":"校招","education":"","requiredTags":[],"dutyTags":["Vue"],"titleTags":[],"url":"%sb","observed":"2026-12-24","deadline":null}
        {"id":%d,"title":"校招技术岗","company":"示例丙","category":"测试","cities":["苏州"],"jobType":"校招","education":"本科","requiredTags":[],"dutyTags":[],"titleTags":[],"url":"%sc","observed":"2026-12-26","deadline":"2026-12-27"}
        """.formatted(JAVA, URL, VUE, URL, NONE, URL);

    private static Path path;
    @Autowired private BoardCatalog catalog;
    @Autowired private FavoriteMapper favorites;

    @DynamicPropertySource static void setup(DynamicPropertyRegistry properties) throws IOException {
        path = Files.writeString(Files.createTempFile("jobfit-projection", ".jsonl"), FILE);
        properties.add("jobfit.board.file", () -> path.toString());
    }

    @AfterAll static void cleanup() throws IOException { Files.deleteIfExists(path); }

    @Test void projectionAndSourceFiltersRetainUnscoredRecords() throws Exception {
        assertTrue(JAVA >= JobBoard.BASE && JAVA <= 9007199254740991L);
        mvc.perform(get("/api/jobs/options")).andExpect(status().isOk())
                .andExpect(jsonPath("$.boardUpdate").doesNotExist())
                .andExpect(jsonPath("$.board.count").value(3))
                .andExpect(jsonPath("$.board.tagged").value(2))
                .andExpect(jsonPath("$.bySource.board.cities.length()").value(3));
        mvc.perform(get("/api/jobs")).andExpect(jsonPath("$.total").value(3))
                .andExpect(jsonPath("$.boardBatch").value("00000000000000000001"))
                .andExpect(jsonPath("$.items[0].job.id").value(VUE))
                .andExpect(jsonPath("$.items[0].match.total").value(100))
                .andExpect(jsonPath("$.items[0].match.available").value(60))
                .andExpect(jsonPath("$.items[0].match.education").doesNotExist())
                .andExpect(jsonPath("$.items[0].match.city").doesNotExist())
                .andExpect(jsonPath("$.items[2].job.id").value(NONE))
                .andExpect(jsonPath("$.items[2].match.total").doesNotExist());
        mvc.perform(get("/api/jobs").param("source", "board").param("q", "java").param("city", "深圳")
                        .param("category", "后端").param("type", "实习"))
                .andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.items[0].match.total").value(65))
                .andExpect(jsonPath("$.items[0].match.available").value(85))
                .andExpect(jsonPath("$.items[0].match.missing[0]").value("Go"))
                .andExpect(jsonPath("$.items[0].job.sourceUrl").value(URL));
        mvc.perform(get("/api/jobs").param("source", "sample")).andExpect(jsonPath("$.total").value(0));
        mvc.perform(get("/api/jobs/1")).andExpect(status().isNotFound());
        mvc.perform(get("/api/jobs").param("source", "all")).andExpect(jsonPath("$.total").value(3));
        mvc.perform(get("/api/jobs").param("source","board").param("tagged","false"))
                .andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.items[0].job.id").value(NONE));
        mvc.perform(get("/api/jobs").param("source","board").param("tagged","true"))
                .andExpect(jsonPath("$.total").value(2));
        mvc.perform(get("/api/jobs").param("unit","MONTH")).andExpect(jsonPath("$.total").value(0));
        mvc.perform(get("/api/jobs").param("city","广")).andExpect(jsonPath("$.total").value(0));
        mvc.perform(get("/api/jobs").param("sort","newest").param("size","1").param("page","2"))
                .andExpect(jsonPath("$.items[0].job.id").value(JAVA));
        mvc.perform(get("/api/jobs").param("minSalary","2").param("maxSalary","1"))
                .andExpect(status().isBadRequest());
    }

    @Test void resumesAreScoredFromTheSessionAndOwnedIndividually() throws Exception {
        var alice = newUser();
        var bob = newUser();
        var form = Map.of("title","对照版","targetRole","后端","city","深圳","expectedSalary",20000,
                "education","硕士","experienceMonths",0,"skills",List.of("Java17","Golang"),"projectText","测试");
        var response = mvc.perform(post("/api/resumes").session(alice).with(csrf()).contentType(APPLICATION_JSON)
                .content(json.writeValueAsBytes(form))).andExpect(status().isCreated()).andReturn();
        String id = json.readTree(response.getResponse().getContentAsByteArray()).get("id").asText();
        mvc.perform(get("/api/jobs/{id}/match", JAVA).session(alice).param("resumeId", id))
                .andExpect(jsonPath("$.match.total").value(100))
                .andExpect(jsonPath("$.match.covered.length()").value(2));
        mvc.perform(get("/api/matches/{id}/compare", JAVA).session(alice).param("base","0").param("other",id))
                .andExpect(jsonPath("$.base.match.total").value(65))
                .andExpect(jsonPath("$.other.match.total").value(100));
        mvc.perform(get("/api/jobs/{id}/match", JAVA).session(bob).param("resumeId",id)).andExpect(status().isNotFound());
        mvc.perform(get("/api/jobs").session(bob).param("resumeId", id)).andExpect(status().isNotFound());
        mvc.perform(get("/api/jobs/{id}/match", JAVA).param("resumeId",id)).andExpect(status().isUnauthorized());
    }

    @Test void savingIsPrivateIdempotentAndIndependentOfApplications() throws Exception {
        var alice = newUser();
        var bob = newUser();
        mvc.perform(put("/api/favorites/{id}", JAVA).with(csrf())).andExpect(status().isUnauthorized());
        mvc.perform(put("/api/favorites/{id}", JAVA).session(alice)).andExpect(status().isForbidden());
        for (long id : new long[]{JAVA, JAVA, NONE}) {
            mvc.perform(put("/api/favorites/{id}", id).session(alice).with(csrf())).andExpect(status().isNoContent());
        }
        mvc.perform(get("/api/jobs").session(alice).param("saved","true")).andExpect(jsonPath("$.total").value(2));
        mvc.perform(get("/api/jobs").session(alice).param("source","board").param("saved","true"))
                .andExpect(jsonPath("$.total").value(2)).andExpect(jsonPath("$.savedCount").value(2))
                .andExpect(jsonPath("$.items[0].job.id").value(JAVA));
        mvc.perform(get("/api/jobs").session(bob).param("saved","true")).andExpect(jsonPath("$.total").value(0));
        var progress = Map.of("stage","PLANNED","note","保留笔记","resumeTitle","对照版");
        mvc.perform(post("/api/applications").session(alice).with(csrf()).contentType(APPLICATION_JSON)
                        .content(json.writeValueAsBytes(Map.of("postingId",JAVA,"progress",progress))))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.sourceUrl").value(URL))
                .andExpect(jsonPath("$.postingId").value(JAVA)).andExpect(jsonPath("$.company").value("示例甲"));
        var listing = Map.of("title","其他","company","其他","city","广州","jobType","实习","sourceUrl",URL);
        mvc.perform(get("/api/applications/statuses")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/applications/statuses").session(alice))
                .andExpect(jsonPath("$[0].stage").value("PLANNED"))
                .andExpect(jsonPath("$[0].postingId").value(JAVA))
                .andExpect(jsonPath("$[0].sourceUrl").value(URL))
                .andExpect(jsonPath("$[0].note").doesNotHaveJsonPath())
                .andExpect(jsonPath("$[0].resumeTitle").doesNotHaveJsonPath());
        mvc.perform(get("/api/applications/statuses").session(bob)).andExpect(jsonPath("$.length()").value(0));
        mvc.perform(post("/api/applications").session(alice).with(csrf()).contentType(APPLICATION_JSON)
                        .content(json.writeValueAsBytes(Map.of("listing",listing,"progress",progress))))
                .andExpect(status().isConflict());
        mvc.perform(delete("/api/favorites/{id}",JAVA).session(bob).with(csrf())).andExpect(status().isNoContent());
        mvc.perform(get("/api/jobs/{id}/match", JAVA).session(alice)).andExpect(jsonPath("$.saved").value(true));
        mvc.perform(delete("/api/favorites/{id}",JAVA).session(alice).with(csrf())).andExpect(status().isNoContent());
        mvc.perform(get("/api/jobs").session(alice).param("saved","true")).andExpect(jsonPath("$.total").value(1));
        mvc.perform(get("/api/applications").session(alice)).andExpect(jsonPath("$[0].note").value("保留笔记"));
        mvc.perform(get("/api/applications").session(bob)).andExpect(jsonPath("$.length()").value(0));
    }

    @Test void retirementKeepsAnOwnersSnapshotOnly(@TempDir Path dir) throws Exception {
        var board = catalog.current();
        var changed = FILE.replace("Java 研发实习", "调整后的名称");
        var refreshed = new JobBoard(json, Files.writeString(dir.resolve("new"),changed).toString());
        assertEquals("调整后的名称", refreshed.resolve(JAVA, board.snapshot(JAVA)).title());
        var unavailable = new JobBoard(json, "");
        assertNull(unavailable.lookup(JAVA));
        assertTrue(unavailable.resolve(JAVA, board.snapshot(JAVA)).sourceName().contains("历史收藏"));
        assertThrows(IllegalStateException.class, () -> unavailable.resolve(VUE, board.snapshot(JAVA)));
        var alice = newUser();
        var bob = newUser();
        long owner = json.readTree(mvc.perform(get("/api/session").session(alice)).andReturn()
                .getResponse().getContentAsByteArray()).at("/user/id").asLong();
        long archived = JobBoard.key(URL + "z");
        favorites.saveBoard(owner, archived, board.snapshot(JAVA).replace(URL, URL+"z")
                .replace(Long.toString(JAVA), Long.toString(archived)));
        mvc.perform(get("/api/jobs/{id}", archived)).andExpect(status().isNotFound());
        mvc.perform(get("/api/jobs/{id}/match", archived).session(bob)).andExpect(status().isNotFound());
        mvc.perform(get("/api/jobs/{id}/match", archived).session(alice))
                .andExpect(jsonPath("$.job.sourceName").value("Job Radar · 历史收藏"));
        mvc.perform(get("/api/jobs").session(alice).param("saved","true"))
                .andExpect(jsonPath("$.items[0].job.sourceUrl").value(URL+"z"));
    }

    @Test void failClosedOnTamperingUnexpectedTextOrBrokenFiles(@TempDir Path dir) throws Exception {
        for (String invalid : List.of(FILE.replace("Java\"", "OtherSkill\""),
                FILE.replace(URL, "http://example.org/"), FILE.replaceFirst("\"title\":","\"raw\":\"x\",\"title\":"),
                FILE.replace("\"count\":3", "\"count\":2"), FILE.replace("\"count\":3", "\"count\":4"))) {
            var file = Files.writeString(dir.resolve("corrupt"), invalid);
            assertThrows(Exception.class, () -> new JobBoard(json, file.toString()));
        }
    }
}
