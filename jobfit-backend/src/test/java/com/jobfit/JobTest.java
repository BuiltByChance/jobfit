package com.jobfit;

import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MvcResult;
import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class JobTest extends ApiTest {
    private static final String JOB = """
        {"title":"测试实习生","company":"测试公司","industry":"软件","category":"测试开发","city":"广州",
         "jobType":"实习","salaryMin":5000,"salaryMax":8000,"education":"大专","experienceMonths":0,
         "skills":["Java","SQL"],"description":"测试用例设计"}
        """;

    private long id(MvcResult result) throws Exception {
        return json.readTree(result.getResponse().getContentAsString()).get("id").asLong();
    }

    @Test void publicDiscoverySearchAndPaging() throws Exception {
        mvc.perform(get("/api/jobs/options")).andExpect(status().isOk())
                .andExpect(jsonPath("$.sample.id").value(0))
                .andExpect(jsonPath("$.skillDictionary[?(@.label == 'JavaScript')].aliases[0]")
                        .value(org.hamcrest.Matchers.hasItem("JS")));
        mvc.perform(get("/api/jobs").param("size","1")).andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].job.sample").value(true))
                .andExpect(jsonPath("$.items[0].match.total").value(90));
        mvc.perform(get("/api/jobs").param("q","JAVA  云帆").param("city","广州").param("minSalary","18000"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(1));
        mvc.perform(get("/api/jobs").param("q","%")).andExpect(jsonPath("$.total").value(0));
        mvc.perform(get("/api/jobs").param("sort","salary").param("size","2").param("page","2"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(2));
        mvc.perform(get("/api/jobs").param("page","0")).andExpect(status().isBadRequest());
        mvc.perform(get("/api/jobs").param("minSalary","20000").param("maxSalary","8000"))
                .andExpect(status().isBadRequest());
        mvc.perform(get("/api/jobs").param("saved","true")).andExpect(status().isUnauthorized());
    }

    @Test void privateRankingAndFavoritesStayWithOwner() throws Exception {
        var owner = newUser();
        var other = newUser();
        long resumeId = id(mvc.perform(post("/api/resumes").session(owner).with(csrf())
                .contentType(APPLICATION_JSON).content(ProfileTest.FORM)).andReturn());
        mvc.perform(get("/api/jobs").param("resumeId", "" + resumeId)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/jobs").session(other).param("resumeId", "" + resumeId)).andExpect(status().isNotFound());
        mvc.perform(get("/api/jobs").session(owner).param("resumeId", "" + resumeId).param("q", "云帆 Java"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items[0].match.skills").value(10));
        var path = "/api/favorites/1";
        for (int i = 0; i < 2; i++) {
            mvc.perform(put(path).session(owner).with(csrf())).andExpect(status().isNoContent());
        }
        mvc.perform(get("/api/jobs").session(owner).param("saved", "true")).andExpect(jsonPath("$.total").value(1));
        mvc.perform(get("/api/jobs").session(other).param("saved", "true")).andExpect(jsonPath("$.total").value(0));
        mvc.perform(delete(path).session(owner).with(csrf())).andExpect(status().isNoContent());
        mvc.perform(get("/api/jobs").session(owner).param("saved", "true")).andExpect(jsonPath("$.total").value(0));
    }

    @Test void adminCanPublishUpdateAndWithdrawJobs() throws Exception {
        var student = newUser();
        var admin = user("manager").roles("ADMIN");
        mvc.perform(post("/api/admin/jobs").session(student).with(csrf()).contentType(APPLICATION_JSON)
                .content(JOB)).andExpect(status().isForbidden());
        mvc.perform(post("/api/admin/jobs").with(admin).with(csrf()).contentType(APPLICATION_JSON)
                .content(JOB.replace("8000","2500"))).andExpect(status().isBadRequest());
        long jobId = id(mvc.perform(post("/api/admin/jobs").with(admin).with(csrf())
                .contentType(APPLICATION_JSON).content(JOB)).andExpect(status().isCreated()).andReturn());
        mvc.perform(put("/api/favorites/" + jobId).session(student).with(csrf())).andExpect(status().isNoContent());
        String path = "/api/admin/jobs/" + jobId;
        mvc.perform(put(path).with(admin).with(csrf()).contentType(APPLICATION_JSON)
                .content(JOB.replace("8000","9500"))).andExpect(status().isOk());
        mvc.perform(get("/api/jobs/" + jobId)).andExpect(jsonPath("$.salaryMax").value(9500));
        mvc.perform(delete(path).with(admin).with(csrf())).andExpect(status().isNoContent());
        mvc.perform(get("/api/jobs/" + jobId)).andExpect(status().isNotFound());
        mvc.perform(get("/api/jobs").session(student)).andExpect(jsonPath("$.savedCount").value(0));
    }
}
