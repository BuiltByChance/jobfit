package com.jobfit;

import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpSession;

import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class ResumeComparisonTest extends ApiTest {
    private static final String PATH = "/api/matches/{jobId}/compare?base={base}&other={other}";

    private long cloudJob() throws Exception {
        var page = mvc.perform(get("/api/jobs").param("q", "云帆 Java").param("source", "sample"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(1)).andReturn();
        return json.readTree(page.getResponse().getContentAsByteArray()).at("/items/0/job/id").asLong();
    }

    private long add(MockHttpSession session, String title, boolean docker) throws Exception {
        ObjectNode form = (ObjectNode) json.readTree(ProfileTest.FORM);
        form.put("title", title).put("city", "广州")
                .put("projectText", "Docker 只写在经历中时不计分");
        var skills = form.putArray("skills");
        for (String s : new String[]{"Java", "Spring Boot", "MySQL", "Redis", "Linux"}) skills.add(s);
        if (docker) skills.add("Docker");
        var response = mvc.perform(post("/api/resumes").session(session).with(csrf())
                .contentType(APPLICATION_JSON).content(json.writeValueAsBytes(form)))
                .andExpect(status().isCreated()).andReturn().getResponse();
        return json.readTree(response.getContentAsByteArray()).get("id").asLong();
    }

    @Test void comparesWithSampleWithoutExposingTheResumeOrChangingTheList() throws Exception {
        var owner = newUser();
        long job = cloudJob(), other = add(owner, "后端项目版", true);
        mvc.perform(get(PATH, job, 0, other).session(owner))
                .andExpect(status().isOk()).andExpect(jsonPath("$.jobId").value(job))
                .andExpect(jsonPath("$.title").value("Java 后端开发工程师"))
                .andExpect(jsonPath("$.base.id").value(0))
                .andExpect(jsonPath("$.base.match.total").value(90))
                .andExpect(jsonPath("$.base.match.missing[0]").value("Docker"))
                .andExpect(jsonPath("$.other.id").value(other))
                .andExpect(jsonPath("$.other.title").value("后端项目版"))
                .andExpect(jsonPath("$.other.match.total").value(100))
                .andExpect(jsonPath("$.other.match.skills").value(60))
                .andExpect(jsonPath("$.other.match.missing").isEmpty())
                .andExpect(jsonPath("$..projectText").isEmpty())
                .andExpect(jsonPath("$..expectedSalary").isEmpty());
        mvc.perform(get("/api/resumes").session(owner)).andExpect(jsonPath("$.length()").value(1));
        mvc.perform(get("/api/jobs").session(owner).param("q", "云帆 Java"))
                .andExpect(jsonPath("$.items[0].match.total").value(90))
                .andExpect(jsonPath("$.savedCount").value(0));
    }

    @Test void ordersTwoPersonalVersionsAndIgnoresUnconfirmedProse() throws Exception {
        var owner = newUser();
        long a = add(owner, "初稿", false), b = add(owner, "定稿", true);
        mvc.perform(get(PATH, cloudJob(), b, a).session(owner))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.base.id").value(b)).andExpect(jsonPath("$.base.match.total").value(100))
                .andExpect(jsonPath("$.other.id").value(a)).andExpect(jsonPath("$.other.match.total").value(90));
    }

    @Test void checksOwnershipInBothDirectionsAndRequiresLogin() throws Exception {
        long job = cloudJob();
        var owner = newUser();
        var stranger = newUser();
        long id = add(owner, "个人版", true);
        mvc.perform(get(PATH, job, 0, id)).andExpect(status().isUnauthorized());
        for (long[] pair : new long[][]{{0, id}, {id, 0}}) {
            mvc.perform(get(PATH, job, pair[0], pair[1]).session(stranger))
                    .andExpect(status().isNotFound()).andExpect(jsonPath("$.message").value("找不到这份简历"))
                    .andExpect(jsonPath("$.base").doesNotExist()).andExpect(jsonPath("$.other").doesNotExist());
        }
    }

    @Test void rejectsDuplicateInvalidAndDeletedReferences() throws Exception {
        var owner = newUser();
        long job = cloudJob(), id = add(owner, "个人版", true);
        for (long[] args : new long[][]{{job, id, id}, {job, 0, 0}, {job, -1, id}, {job, id, -1}, {0, 0, id}}) {
            mvc.perform(get(PATH, args[0], args[1], args[2]).session(owner)).andExpect(status().isBadRequest());
        }
        mvc.perform(get(PATH, Long.MAX_VALUE, 0, id).session(owner)).andExpect(status().isNotFound());
        mvc.perform(delete("/api/resumes/" + id).session(owner).with(csrf())).andExpect(status().isNoContent());
        mvc.perform(get(PATH, job, 0, id).session(owner)).andExpect(status().isNotFound());
    }
}
