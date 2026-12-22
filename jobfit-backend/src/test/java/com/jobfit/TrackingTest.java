package com.jobfit;

import java.util.HashMap;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.MvcResult;
import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class TrackingTest extends ApiTest {
    private static final String API = "/api/applications";
    private static final Map<String, Object> PLAN =
            Map.of("stage", "PLANNED", "note", "准备项目演示", "resumeTitle", "实习简历");
    private static final Map<String, Object> LISTING = Map.of(
            "title", "测试开发", "company", "示例实验室", "city", "深圳、广州",
            "jobType", "实习", "sourceUrl", "https://example.org/jobs/1", "deadline", "2027-01-05");

    private long id(MvcResult result) throws Exception {
        return json.readTree(result.getResponse().getContentAsByteArray()).get("id").asLong();
    }

    private ResultActions create(MockHttpSession owner, Object body) throws Exception {
        return mvc.perform(post(API).session(owner).with(csrf()).contentType(APPLICATION_JSON)
                .content(json.writeValueAsBytes(body)));
    }

    private ResultActions edit(MockHttpSession owner, long id, int version, Object progress) throws Exception {
        return mvc.perform(put(API + "/" + id).session(owner).with(csrf()).contentType(APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("revision", version, "progress", progress))));
    }

    @Test void requiresLoginCsrfAndOneSource() throws Exception {
        var owner = newUser();
        mvc.perform(get(API)).andExpect(status().isUnauthorized());
        mvc.perform(post(API).session(owner).contentType(APPLICATION_JSON).content("{}"))
                .andExpect(status().isForbidden());
        create(owner, Map.of("progress", PLAN)).andExpect(status().isBadRequest());
        create(owner, Map.of("postingId", 24, "listing", LISTING, "progress", PLAN))
                .andExpect(status().isBadRequest());
        create(owner, Map.of("postingId", 999999, "progress", PLAN)).andExpect(status().isNotFound());
        create(owner, Map.of("postingId", 24, "accountId", 100, "progress", PLAN))
                .andExpect(status().isBadRequest());
    }

    @Test void accountIsolationUniquenessAndStaleWriteProtection() throws Exception {
        var owner = newUser();
        var other = newUser();
        var payload = Map.of("postingId", 24, "progress", PLAN);
        long record = id(create(owner, payload).andExpect(status().isCreated())
                .andExpect(jsonPath("$.title").value("Java 后端开发工程师"))
                .andExpect(jsonPath("$.sourceType").value("SAMPLE"))
                .andExpect(jsonPath("$.revision").value(1))
                .andExpect(jsonPath("$.accountId").doesNotExist()).andReturn());
        create(owner, payload).andExpect(status().isConflict());
        mvc.perform(get(API).session(other)).andExpect(jsonPath("$.length()").value(0));
        edit(other, record, 1, PLAN).andExpect(status().isNotFound());
        mvc.perform(delete(API + "/" + record).param("revision","1").session(other).with(csrf()))
                .andExpect(status().isNotFound());
        create(other, payload).andExpect(status().isCreated());
        edit(owner, record, 1, Map.of("stage","INTERVIEW","appliedOn","2026-01-12",
                        "followUp","2026-01-13","note","  准备面试  ","resumeTitle","第 2 版"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.revision").value(2))
                .andExpect(jsonPath("$.note").value("准备面试"));
        edit(owner, record, 1, PLAN).andExpect(status().isConflict());
        mvc.perform(delete(API + "/" + record).param("revision","1").session(owner).with(csrf()))
                .andExpect(status().isConflict());
        edit(owner, record, 2, PLAN).andExpect(status().isOk());
        mvc.perform(get(API).session(owner)).andExpect(jsonPath("$[0].revision").value(3))
                .andExpect(jsonPath("$[0].appliedOn").isEmpty()).andExpect(jsonPath("$[0].followUp").isEmpty());
        mvc.perform(delete(API + "/" + record).param("revision","3").session(owner).with(csrf()))
                .andExpect(status().isNoContent());
        mvc.perform(get(API).session(owner)).andExpect(jsonPath("$.length()").value(0));
        mvc.perform(get(API).session(other)).andExpect(jsonPath("$.length()").value(1));
    }

    @Test void indexAcceptsOnlyMetadataAndHttpsLinks() throws Exception {
        var owner = newUser();
        for (String value : new String[]{"javascript:alert(1)", "http://example.org", "https://@example.org/job",
                "https://u:p@example.org", "https://", "https://example.org:99999"}) {
            var invalid = new HashMap<>(LISTING);
            invalid.put("sourceUrl", value);
            create(owner, Map.of("listing", invalid, "progress", PLAN)).andExpect(status().isBadRequest());
        }
        var extra = new HashMap<>(LISTING);
        extra.put("description","不会复制整篇正文");
        create(owner, Map.of("listing", extra, "progress", PLAN)).andExpect(status().isBadRequest());
        var data = Map.of("listing",LISTING,"progress", PLAN);
        create(owner, data).andExpect(status().isCreated())
                .andExpect(jsonPath("$.sourceType").value("INDEX"))
                .andExpect(jsonPath("$.deadline").value("2027-01-05"))
                .andExpect(jsonPath("$.note").value("准备项目演示"));
        create(owner, data).andExpect(status().isConflict());
    }

    @Test void validatesProgressDatesAndNoteBoundaries() throws Exception {
        var owner = newUser();
        var form = new HashMap<>(PLAN);
        form.put("note", "测".repeat(1001));
        create(owner, Map.of("postingId",24,"progress", form)).andExpect(status().isBadRequest());
        form.put("note", "测".repeat(1000));
        form.put("appliedOn", "2026-01-02");
        create(owner, Map.of("postingId",24,"progress", form)).andExpect(status().isBadRequest());
        form.put("stage", "APPLIED");
        form.put("followUp", "2026-01-01");
        create(owner, Map.of("postingId",24,"progress", form)).andExpect(status().isBadRequest());
        form.put("stage", "CLOSED");
        form.put("followUp", "2026-01-02");
        create(owner, Map.of("postingId",24,"progress", form)).andExpect(status().isBadRequest());
        form.put("stage", "APPLIED");
        form.remove("followUp");
        form.put("appliedOn", "9999-12-31");
        create(owner, Map.of("postingId",24,"progress", form)).andExpect(status().isBadRequest());
        form.put("appliedOn", "2026-01-02");
        form.put("followUp", "2026-01-02");
        create(owner, Map.of("postingId",24,"progress", form)).andExpect(status().isCreated());
    }

    @Test void catalogRemovalPreservesPrivateHistory() throws Exception {
        var owner = newUser();
        var admin = user("qa_admin").roles("ADMIN");
        String input = """
            {"title":"测试实习生","company":"测试单位","industry":"软件","category":"测试开发","city":"广州",
             "jobType":"实习","salaryMin":5000,"salaryMax":8000,"education":"大专","experienceMonths":0,
             "skills":["Java"],"description":"测试用例设计","deadline":"2027-06-30"}
            """;
        long job = id(mvc.perform(post("/api/admin/jobs").with(admin).with(csrf())
                .contentType(APPLICATION_JSON).content(input)).andExpect(status().isCreated()).andReturn());
        create(owner, Map.of("postingId", job, "progress", PLAN)).andExpect(status().isCreated())
                .andExpect(jsonPath("$.deadline").value("2027-06-30"));
        mvc.perform(put("/api/admin/jobs/" + job).with(admin).with(csrf()).contentType(APPLICATION_JSON)
                .content(input.replace("2027-06-30", "2027-07-31"))).andExpect(status().isOk());
        mvc.perform(get("/api/jobs/" + job)).andExpect(jsonPath("$.deadline").value("2027-07-31"));
        mvc.perform(get(API).session(owner)).andExpect(jsonPath("$[0].deadline").value("2027-06-30"));
        mvc.perform(delete("/api/admin/jobs/" + job).with(admin).with(csrf())).andExpect(status().isNoContent());
        mvc.perform(get(API).session(owner)).andExpect(jsonPath("$[0].title").value("测试实习生"))
                .andExpect(jsonPath("$[0].note").value("准备项目演示"));
    }
}
