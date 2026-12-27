package com.jobfit;

import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpSession;

import static org.hamcrest.Matchers.nullValue;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class PasswordChangeTest extends ApiTest {
    private static final String PATH = "/api/account/password";

    private MockHttpSession signIn(String name, String password) throws Exception {
        return (MockHttpSession) mvc.perform(post("/api/auth/login").with(csrf())
                .param("username", name).param("password", password))
                .andExpect(status().isNoContent()).andReturn().getRequest().getSession(false);
    }

    private String change(String current, String replacement) throws Exception {
        return json.writeValueAsString(Map.of("currentPassword", current, "newPassword", replacement));
    }

    @Test void verifiesTheOwnerWithoutChangingOtherAccountsOrAccountData() throws Exception {
        String name = username(), old = UUID.randomUUID().toString(), next = UUID.randomUUID().toString();
        mvc.perform(post("/api/auth/register").with(csrf()).contentType(APPLICATION_JSON)
                .content(registration(name, old))).andExpect(status().isCreated());
        var main = signIn(name, old);
        var otherDevice = signIn(name, old);
        var idlePage = signIn(name, old);
        var otherAccount = newUser();
        mvc.perform(put("/api/account").session(main).with(csrf()).contentType(APPLICATION_JSON)
                .content("{\"displayName\":\"测试昵称\"}")).andExpect(status().isOk());
        var before = mvc.perform(get("/api/session").session(main)).andReturn();
        long id = json.readTree(before.getResponse().getContentAsByteArray()).at("/user/id").asLong();
        assertTrue(id > 0);
        mvc.perform(put(PATH).session(main).with(csrf()).contentType(APPLICATION_JSON).content(change(old, next)))
                .andExpect(status().isNoContent()).andExpect(content().string(""));
        assertTrue(main.isInvalid());
        mvc.perform(get("/api/resumes").session(otherDevice)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/session").session(idlePage)).andExpect(status().isOk())
                .andExpect(jsonPath("$.user").value(nullValue())).andExpect(jsonPath("$.csrfToken").isNotEmpty());
        mvc.perform(get("/api/resumes").session(otherAccount)).andExpect(status().isOk());
        mvc.perform(post("/api/auth/login").with(csrf()).param("username", name).param("password", old))
                .andExpect(status().isUnauthorized());
        var fresh = signIn(name, next);
        mvc.perform(get("/api/session").session(fresh)).andExpect(status().isOk())
                .andExpect(jsonPath("$.user.id").value((int) id))
                .andExpect(jsonPath("$.user.displayName").value("测试昵称"))
                .andExpect(jsonPath("$.user.passwordHash").doesNotExist())
                .andExpect(jsonPath("$.user.passwordVersion").doesNotExist());
    }

    @Test void changingPasswordRequiresSessionCsrfCurrentPasswordAndValidReplacement() throws Exception {
        String name = username(), old = UUID.randomUUID().toString(), next = UUID.randomUUID().toString();
        mvc.perform(post("/api/auth/register").with(csrf()).contentType(APPLICATION_JSON)
                .content(registration(name, old))).andExpect(status().isCreated());
        var owner = signIn(name, old);
        mvc.perform(put(PATH).with(csrf()).contentType(APPLICATION_JSON).content(change(old, next)))
                .andExpect(status().isUnauthorized());
        mvc.perform(put(PATH).session(owner).contentType(APPLICATION_JSON).content(change(old, next)))
                .andExpect(status().isForbidden());
        for (var body : new String[]{change(next, old), change(old, old), change(old, "short"),
                change(old, "密".repeat(25)), change(old, " "), change(" ", next),
                change(old, next).replace("}", ",\"accountId\":10}")}) {
            mvc.perform(put(PATH).session(owner).with(csrf()).contentType(APPLICATION_JSON).content(body))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.message").isNotEmpty())
                    .andExpect(jsonPath("$.newPassword").doesNotExist())
                    .andExpect(jsonPath("$.currentPassword").doesNotExist());
        }
        mvc.perform(get("/api/session").session(owner)).andExpect(jsonPath("$.user.username").value(name));
        signIn(name, old);
        mvc.perform(put(PATH).session(owner).with(csrf()).contentType(APPLICATION_JSON)
                .content(change(old, "密".repeat(24)))).andExpect(status().isNoContent());
        signIn(name, "密".repeat(24));
    }
}
