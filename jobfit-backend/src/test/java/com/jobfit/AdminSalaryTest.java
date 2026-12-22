package com.jobfit;

import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.test.web.servlet.ResultActions;

import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class AdminSalaryTest extends ApiTest {
    private static final String BASE = "/api/admin/jobs";
    private static final String FORM = """
            {"title":"计薪测试岗","company":"示例单位","industry":"软件","category":"测试开发","city":"广州",
             "jobType":"实习","education":"大专","experienceMonths":0,
             "skills":["Java","SQL"],"description":"测试用例设计"}
            """;

    private ObjectNode salary(String unit, Integer min, Integer max) throws Exception {
        ObjectNode node = (ObjectNode) json.readTree(FORM);
        if (unit != null) node.put("salaryUnit", unit);
        node.put("salaryMin", min);
        node.put("salaryMax", max);
        return node;
    }

    private ResultActions create(ObjectNode job) throws Exception {
        return mvc.perform(post(BASE).with(user("manager").roles("ADMIN")).with(csrf())
                .contentType(APPLICATION_JSON).content(job.toString()));
    }

    private ResultActions edit(long id, ObjectNode job) throws Exception {
        return mvc.perform(put(BASE + "/" + id).with(user("manager").roles("ADMIN")).with(csrf())
                .contentType(APPLICATION_JSON).content(job.toString()));
    }

    private long insert(ObjectNode job) throws Exception {
        var reply = create(job).andExpect(status().isCreated()).andReturn().getResponse();
        return json.readTree(reply.getContentAsByteArray()).get("id").asLong();
    }

    @Test void salaryChangesPersistAndResetBothAmounts() throws Exception {
        long id = insert(salary("DAY", 150, 200));
        mvc.perform(get("/api/jobs?source=custom&unit=DAY&minSalary=200&sort=salary"))
                .andExpect(jsonPath("$.items[0].job.id").value(id))
                .andExpect(jsonPath("$.items[0].job.salaryMax").value(200))
                .andExpect(jsonPath("$.items[0].match.salary").doesNotExist())
                .andExpect(jsonPath("$.items[0].match.available").value(95));
        for (String unit : new String[]{"NEGOTIABLE", "UNKNOWN"}) {
            edit(id, salary(unit, null, null)).andExpect(status().isOk());
            mvc.perform(get("/api/jobs/" + id)).andExpect(status().isOk())
                    .andExpect(jsonPath("$.salaryUnit").value(unit))
                    .andExpect(jsonPath("$.salaryMin").doesNotExist())
                    .andExpect(jsonPath("$.salaryMax").doesNotExist());
            mvc.perform(get("/api/jobs?source=custom&unit=" + unit))
                    .andExpect(jsonPath("$.items[0].job.id").value(id))
                    .andExpect(jsonPath("$.items[0].match.salary").doesNotExist());
            mvc.perform(get("/api/jobs?source=custom&unit=DAY")).andExpect(jsonPath("$.total").value(0));
        }
        edit(id, salary("MONTH", 1, 200000)).andExpect(status().isOk());
        mvc.perform(get("/api/jobs?source=custom&unit=MONTH&sort=salary"))
                .andExpect(jsonPath("$.items[0].job.salaryMin").value(1))
                .andExpect(jsonPath("$.items[0].job.salaryMax").value(200000))
                .andExpect(jsonPath("$.items[0].match.salary").value(5))
                .andExpect(jsonPath("$.items[0].match.available").value(100));
    }

    @Test void legacyMonthlyFormsCannotSilentlyRelabelDailyPay() throws Exception {
        long id = insert(salary(null, 8000, 8000));
        edit(id, salary(null, 8100, 8100))
                .andExpect(status().isOk()).andExpect(jsonPath("$.salaryUnit").value("MONTH"));
        edit(id, salary("DAY", 180, 180)).andExpect(status().isOk());
        edit(id, salary(null, 180, 180)).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("编辑非月薪岗位时请明确选择计薪单位"));
        edit(id, salary("UNKNOWN", 180, 180)).andExpect(status().isBadRequest());
        mvc.perform(get("/api/jobs/" + id)).andExpect(jsonPath("$.salaryUnit").value("DAY"))
                .andExpect(jsonPath("$.salaryMin").value(180))
                .andExpect(jsonPath("$.salaryMax").value(180));
    }

    @ParameterizedTest
    @CsvSource(value = {
            "NEGOTIABLE, null, null", "UNKNOWN, null, null", "DAY, 1, 1", "MONTH, 200000, 200000"
    }, nullValues = "null")
    void acceptsEveryPayUnit(String unit, Integer min, Integer max) throws Exception {
        long id = insert(salary(unit, min, max));
        mvc.perform(get("/api/jobs/" + id)).andExpect(jsonPath("$.salaryUnit").value(unit));
    }

    @ParameterizedTest
    @CsvSource(value = {
            "DAY, null, null", "MONTH, null, 100", "DAY, 150, null", "MONTH, 5000, 4999",
            "DAY, 0, 110", "DAY, 200001, 200001", "MONTH, 1, 200001", "MONTH, 1, -1",
            "NEGOTIABLE, 1, null", "UNKNOWN, null, 2", "UNKNOWN, 1, 2", "HOUR, 20, 30",
            "null, null, null"
    }, nullValues = "null")
    void rejectsInvalidUnitsAndInconsistentAmounts(String unit, Integer min, Integer max) throws Exception {
        create(salary(unit, min, max)).andExpect(status().isBadRequest());
        mvc.perform(get("/api/jobs?source=custom")).andExpect(jsonPath("$.total").value(0));
    }

    @Test void rejectsFractionalPayInsteadOfRoundingDown() throws Exception {
        create(salary("DAY", 180, 220).put("salaryMin", 180.7)).andExpect(status().isBadRequest());
    }
}
