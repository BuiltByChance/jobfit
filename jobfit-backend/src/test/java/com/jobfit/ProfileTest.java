package com.jobfit;

import org.junit.jupiter.api.Test;
import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class ProfileTest extends ApiTest {
    static final String FORM = """
        {"title":"求职版","targetRole":"Java 后端","city":"深圳","expectedSalary":9000,
         "education":"本科","experienceMonths":6,"skills":["Java","vue.js","Vue 3","SQL"],
         "projectText":"使用 SQL 分析成绩"}
        """;

    @Test void editsOwnResumeAndRejectsOtherAccounts() throws Exception {
        var owner = newUser();
        var other = newUser();
        var created = mvc.perform(post("/api/resumes").session(owner).with(csrf())
                .contentType(APPLICATION_JSON).content(FORM)).andExpect(status().isCreated())
                .andExpect(jsonPath("$.skills.length()").value(3)).andReturn();
        var id = json.readTree(created.getResponse().getContentAsString()).get("id").asLong();
        String path = "/api/resumes/" + id;
        mvc.perform(get("/api/resumes").session(other)).andExpect(jsonPath("$.length()").value(0));
        mvc.perform(put(path).session(other).with(csrf()).contentType(APPLICATION_JSON).content(FORM))
                .andExpect(status().isNotFound());
        mvc.perform(delete(path).session(other).with(csrf())).andExpect(status().isNotFound());
        mvc.perform(put(path).session(owner).with(csrf()).contentType(APPLICATION_JSON)
                .content(FORM.replace("深圳", "广州"))).andExpect(status().isOk());
        mvc.perform(get("/api/resumes").session(owner)).andExpect(jsonPath("$[0].city").value("广州"));
        mvc.perform(delete(path).session(owner).with(csrf())).andExpect(status().isNoContent());
        mvc.perform(get("/api/resumes").session(owner)).andExpect(jsonPath("$.length()").value(0));
    }

    @Test void rejectsInvalidSalarySkillsAndAnonymousAccess() throws Exception {
        mvc.perform(get("/api/resumes")).andExpect(status().isUnauthorized());
        var session = newUser();
        for (String invalid : new String[]{FORM.replace("9000", "-1"), FORM.replace("9000", "200001"),
                FORM.replace("SQL", "SQL,Java"), FORM.replace("本科", "不限")}) {
            mvc.perform(post("/api/resumes").session(session).with(csrf()).contentType(APPLICATION_JSON)
                    .content(invalid)).andExpect(status().isBadRequest());
        }
    }
}
