package com.jobfit.jobs;

import com.jobfit.ApiTest;
import jakarta.validation.Validator;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class SourceTest extends ApiTest {
    // Made up locally. This URL is only a parser fixture and is never fetched.
    private static final String DAY = """
        [{"company":"用例","title":"测试岗位","city":"北京、广州","category":"测试开发",
          "education":"本科","skills":["Go / Java / C++"],"description":"虚构数据",
          "jobType":"实习","salaryUnit":"DAY","salaryMin":150,"salaryMax":200,
          "sourceUrl":"https://www.nowcoder.com/jobs/detail/example","sourceName":"虚构测试",
          "checkedOn":"2026-12-22","deadline":"2027-02-28"}]
        """;
    @Autowired JobMapper jobs;
    @Autowired Validator validator;
    @TempDir Path temp;

    private void load(String text) throws Exception {
        Path file = Files.writeString(temp.resolve("source.json"), text);
        new SourceImporter(json, jobs, validator, file.toString()).run(null);
    }

    @Test void noDoubleCountingAndNoImplicitPayConversion() throws Exception {
        load(DAY);
        load(DAY);
        mvc.perform(get("/api/jobs").param("city","广州")).andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(1)).andExpect(jsonPath("$.items[0].job.salaryUnit").value("DAY"))
                .andExpect(jsonPath("$.items[0].match.available").value(85))
                .andExpect(jsonPath("$.items[0].match.total").value(100));
        mvc.perform(get("/api/jobs").param("unit","MONTH")).andExpect(jsonPath("$.total").value(0));
        mvc.perform(get("/api/jobs").param("unit","DAY").param("minSalary","200")).andExpect(jsonPath("$.total").value(1));
        mvc.perform(get("/api/jobs").param("unit","DAY").param("minSalary","201")).andExpect(jsonPath("$.total").value(0));
        mvc.perform(get("/api/jobs").param("sort","salary").param("unit","UNKNOWN")).andExpect(status().isBadRequest());
        mvc.perform(get("/api/jobs").param("source","sample")).andExpect(jsonPath("$.total").value(24));
        load(DAY.replace("2026-12-22","2026-12-23").replace("DAY","UNKNOWN")
                .replace("150","null").replace("200","null"));
        mvc.perform(get("/api/jobs").param("source","public")).andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.items[0].job.salaryMin").doesNotExist())
                .andExpect(jsonPath("$.items[0].job.salaryUnit").value("UNKNOWN"));
    }

    @Test void filterMenusDoNotMixSources() throws Exception {
        load(DAY);
        mvc.perform(get("/api/jobs/options")).andExpect(status().isOk())
                .andExpect(jsonPath("$.publicCount").value(1))
                .andExpect(jsonPath("$.bySource.public.cities.length()").value(2))
                .andExpect(jsonPath("$.bySource.public.cities[0]").value("北京"))
                .andExpect(jsonPath("$.bySource.public.cities[1]").value("广州"))
                .andExpect(jsonPath("$.bySource.public.categories.length()").value(1))
                .andExpect(jsonPath("$.bySource.public.categories[0]").value("测试开发"))
                .andExpect(jsonPath("$.bySource.custom.cities").isEmpty())
                .andExpect(jsonPath("$.bySource.sample.cities").isNotEmpty());
    }

    @Test void salaryIntervalsOverlapAtEitherEndpointButNeverAcrossUnits() throws Exception {
        load(DAY);
        // A 150–200 daily offer should match both adjacent ranges, including a shared endpoint.
        for (int[] range : new int[][]{
                {0, 149, 0}, {0, 150, 1}, {150, 150, 1}, {160, 180, 1},
                {200, 200, 1}, {200, 250, 1}, {201, 300, 0}, {0, 200000, 1}}) {
            mvc.perform(get("/api/jobs").param("source", "public").param("unit", "DAY")
                            .param("minSalary", String.valueOf(range[0]))
                            .param("maxSalary", String.valueOf(range[1])))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(range[2]));
        }
        mvc.perform(get("/api/jobs").param("source", "public").param("maxSalary", "200"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(0));
        for (String invalid : new String[]{"-1", "200001", "1.5"}) {
            mvc.perform(get("/api/jobs").param("unit", "DAY").param("maxSalary", invalid))
                    .andExpect(status().isBadRequest());
        }
        for (String unit : new String[]{"UNKNOWN", "NEGOTIABLE"}) {
            mvc.perform(get("/api/jobs").param("unit", unit).param("minSalary", "0"))
                    .andExpect(status().isBadRequest());
        }
    }

    @Test void refusesUnverifiedSourceOrInconsistentAmounts() {
        assertThrows(IllegalArgumentException.class, () -> load(DAY.replace("www.nowcoder.com","localhost")));
        assertThrows(IllegalArgumentException.class, () -> load(DAY.replace("DAY","UNKNOWN")));
        assertThrows(IllegalArgumentException.class, () -> load(DAY.replace("2027-02-28","2020-02-28")));
    }
}
