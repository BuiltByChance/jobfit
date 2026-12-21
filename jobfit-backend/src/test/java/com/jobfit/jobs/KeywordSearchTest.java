package com.jobfit.jobs;

import com.jobfit.ApiTest;
import org.junit.jupiter.api.Test;

import static org.hamcrest.Matchers.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class KeywordSearchTest extends ApiTest {
    @Test void languageNamesAreIndependentFromLongerTokens() throws Exception {
        mvc.perform(get("/api/jobs").param("q", "Java").param("size", "50"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[*].job.title", not(hasItem("Web 前端实习生"))));
        mvc.perform(get("/api/jobs").param("q", "青禾 JS"))
                .andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.items[0].job.title").value("Web 前端实习生"))
                .andExpect(jsonPath("$.items[0].hits[*].text", hasItem("JavaScript")));
        mvc.perform(get("/api/jobs").param("q", "K8s"))
                .andExpect(jsonPath("$.items[0].job.title").value("平台研发工程师"));
        mvc.perform(get("/api/jobs").param("q", "云帆 SQL")).andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.items[0].job.title").value("数据平台研发实习生"));
    }

    @Test void structuredTermsWorkWithOrWithoutSpacesAndWithFullWidthText() throws Exception {
        for (String q : new String[]{"广州Java后端实习", "广州 JAva  后端 实习生", "青禾 Ｊａｖａ 实习", "青禾 springboot", "青禾 Spring Boot"}) {
            mvc.perform(get("/api/jobs").param("q", q))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(1))
                    .andExpect(jsonPath("$.items[0].job.title").value("Java 开发实习生"))
                    .andExpect(jsonPath("$.items[0].match.total").value(83));
        }
        mvc.perform(get("/api/jobs").param("q", "vue3 广州前端校招"))
                .andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.items[0].job.company").value("白鹭云科"));
        mvc.perform(get("/api/jobs").param("q", "实习").param("type","校招"))
                .andExpect(jsonPath("$.total").value(0));
    }

    @Test void relevanceRanksAllCandidatesBeforePagingAndPreservesOtherFilters() throws Exception {
        mvc.perform(get("/api/jobs").param("q","Java").param("sort","relevance").param("size","1"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.total", greaterThan(1)))
                .andExpect(jsonPath("$.items[0].job.title", containsString("Java")))
                .andExpect(jsonPath("$.items[0].hits[0].field").value("岗位"));
        mvc.perform(get("/api/jobs").param("q","Java").param("sort","salary").param("size","1"))
                .andExpect(jsonPath("$.items[0].job.salaryMax").value(26000));
        mvc.perform(get("/api/jobs").param("q","Docker").param("city","上海"))
                .andExpect(jsonPath("$.total").value(0));
        mvc.perform(get("/api/jobs").param("q", "C++")).andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.items[0].hits[0].text").value("C++"));
        for (String q : new String[]{"%", "!!!", "C#", "青禾 JavaScript SpringBoot"}) {
            mvc.perform(get("/api/jobs").param("q",q)).andExpect(jsonPath("$.total").value(0));
        }
    }
}
