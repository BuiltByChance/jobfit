package com.jobfit;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.ActiveProfilesResolver;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;

import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(properties = "jobfit.fixtures=true")
@AutoConfigureMockMvc
@ActiveProfiles(resolver = ApiTest.Database.class)
@Transactional
public abstract class ApiTest {
    @Autowired protected MockMvc mvc;
    @Autowired protected ObjectMapper json;

    public static class Database implements ActiveProfilesResolver {
        @Override public String[] resolve(Class<?> testClass) {
            return new String[]{Boolean.getBoolean("jobfit.test.mysql") ? "mysql-test" : "test"};
        }
    }

    protected String username() {
        return "u_" + UUID.randomUUID().toString().substring(0, 8);
    }

    protected String registration(String username, String password) throws Exception {
        return json.writeValueAsString(Map.of("username", username, "displayName", "测试同学", "password", password));
    }

    protected MockHttpSession newUser() throws Exception {
        var name = username();
        var password = UUID.randomUUID().toString();
        mvc.perform(post("/api/auth/register").with(csrf()).contentType(APPLICATION_JSON)
                .content(registration(name, password))).andExpect(status().isCreated());
        return (MockHttpSession) mvc.perform(post("/api/auth/login").with(csrf())
                .param("username", name).param("password", password))
                .andExpect(status().isNoContent()).andReturn().getRequest().getSession(false);
    }
}
