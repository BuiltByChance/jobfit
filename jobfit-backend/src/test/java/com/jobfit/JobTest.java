package com.jobfit;

import com.fasterxml.jackson.databind.node.ObjectNode;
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

    @Test void badSearchFormatsHaveActionableMessages() throws Exception {
        for (String badNumber : new String[] {"1.5", "一万", "2147483648"}) {
            for (String param : new String[] {"minSalary", "maxSalary"}) {
                mvc.perform(get("/api/jobs").param(param, badNumber))
                        .andExpect(status().isBadRequest())
                        .andExpect(jsonPath("$.message").value("薪资请输入 0 到 200000 之间的整数"));
            }
        }
        mvc.perform(get("/api/jobs").param("page", "第一页"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("请检查请求格式或参数类型"));
    }

    @Test void invalidFiltersDescribeTheirAllowedValues() throws Exception {
        for (String[] field : new String[][] {
                {"minSalary", "-1", "最低薪资不能低于 0 元"},
                {"maxSalary", "200001", "最高薪资不能超过 200000 元"},
                {"unit", "HOUR", "计薪单位请选择月薪、日薪、面议或未披露"},
                {"type", "社招", "招聘类型请选择校招或实习"},
                {"source", "other", "请选择有效的岗位来源"},
                {"sort", "highest", "请选择有效的排序方式"}
        }) {
            mvc.perform(get("/api/jobs").param(field[0], field[1]))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.message").value(field[2]));
        }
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

    @Test void clearingExperienceAndDeadlineRemovesBothValuesWithoutAwardingExperience() throws Exception {
        var admin = user("manager").roles("ADMIN");
        var job = (ObjectNode) json.readTree(JOB);
        job.put("experienceMonths", 600).put("deadline", "2028-02-29");
        long jobId = id(mvc.perform(post("/api/admin/jobs").with(admin).with(csrf())
                .contentType(APPLICATION_JSON).content(job.toString())).andExpect(status().isCreated()).andReturn());
        String path = "/api/admin/jobs/" + jobId;
        mvc.perform(get("/api/jobs?source=custom"))
                .andExpect(jsonPath("$.items[0].job.deadline").value("2028-02-29"))
                .andExpect(jsonPath("$.items[0].job.experienceMonths").value(600))
                .andExpect(jsonPath("$.items[0].match.experience").value(0));
        job.putNull("experienceMonths").putNull("deadline");
        mvc.perform(put(path).with(admin).with(csrf()).contentType(APPLICATION_JSON)
                .content(job.toString())).andExpect(status().isOk());
        mvc.perform(get("/api/jobs?source=custom"))
                .andExpect(jsonPath("$.items[0].job.deadline").doesNotExist())
                .andExpect(jsonPath("$.items[0].job.experienceMonths").doesNotExist())
                .andExpect(jsonPath("$.items[0].match.experience").doesNotExist())
                .andExpect(jsonPath("$.items[0].match.available").value(90));
        job.put("experienceMonths", 0);
        mvc.perform(put(path).with(admin).with(csrf()).contentType(APPLICATION_JSON)
                .content(job.toString())).andExpect(status().isOk());
        mvc.perform(get("/api/jobs?source=custom"))
                .andExpect(jsonPath("$.items[0].match.experience").value(10))
                .andExpect(jsonPath("$.items[0].match.available").value(100));
    }

    @Test void invalidExperienceOrCalendarDateCannotPublishAJob() throws Exception {
        var admin = user("manager").roles("ADMIN");
        var job = (ObjectNode) json.readTree(JOB);
        for (int months : new int[]{-1, 601}) {
            job.put("experienceMonths", months);
            mvc.perform(post("/api/admin/jobs").with(admin).with(csrf()).contentType(APPLICATION_JSON)
                    .content(job.toString())).andExpect(status().isBadRequest());
        }
        job.putNull("experienceMonths");
        for (String date : new String[]{"0999-01-01", "2027-02-29", "2027-13-01", "2027/12/31"}) {
            job.put("deadline", date);
            mvc.perform(post("/api/admin/jobs").with(admin).with(csrf()).contentType(APPLICATION_JSON)
                    .content(job.toString())).andExpect(status().isBadRequest());
        }
        mvc.perform(get("/api/jobs?source=custom")).andExpect(jsonPath("$.total").value(0));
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
