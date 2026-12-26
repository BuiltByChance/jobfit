package com.jobfit;

import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpSession;

import static org.hamcrest.Matchers.*;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class AccountTest extends ApiTest {
    @Test void browserSessionLifecycle() throws Exception {
        var name = username();
        var password = UUID.randomUUID().toString();
        var first = mvc.perform(get("/api/session")).andExpect(status().isOk())
                .andExpect(jsonPath("$.guidedDemo").value(false))
                .andExpect(jsonPath("$.user").value(nullValue())).andReturn();
        var session = (MockHttpSession) first.getRequest().getSession(false);
        var token = json.readTree(first.getResponse().getContentAsString()).get("csrfToken").asText();
        assertFalse(token.isBlank());
        mvc.perform(post("/api/auth/register").session(session).header("X-CSRF-TOKEN", token)
                .contentType(APPLICATION_JSON).content(registration(name, password)))
                .andExpect(status().isCreated());
        mvc.perform(post("/api/auth/login").session(session).header("X-CSRF-TOKEN", token)
                .param("username", name).param("password", password)).andExpect(status().isNoContent());
        var loggedIn = mvc.perform(get("/api/session").session(session)).andExpect(status().isOk())
                .andExpect(jsonPath("$.user.username").value(name))
                .andExpect(jsonPath("$.user.admin").value(false))
                .andExpect(jsonPath("$.user.passwordHash").doesNotExist()).andReturn();
        var nextToken = json.readTree(loggedIn.getResponse().getContentAsString()).get("csrfToken").asText();
        mvc.perform(put("/api/account").session(session).header("X-CSRF-TOKEN", nextToken)
                .contentType(APPLICATION_JSON).content("{\"displayName\":\"小林\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.displayName").value("小林"));
        mvc.perform(get("/api/admin/jobs").session(session)).andExpect(status().isForbidden());
        mvc.perform(post("/api/auth/logout").session(session).header("X-CSRF-TOKEN", nextToken))
                .andExpect(status().isNoContent())
                .andExpect(cookie().maxAge("JOBFIT_SESSION", 0));
        mvc.perform(put("/api/account").with(csrf())).andExpect(status().isUnauthorized());
    }

    @Test void rejectsInvalidInputAndDuplicateAccounts() throws Exception {
        String name = username();
        var value = registration(name, UUID.randomUUID().toString());
        mvc.perform(post("/api/auth/register").with(csrf()).contentType(APPLICATION_JSON)
                .content(registration(name, "short"))).andExpect(status().isBadRequest());
        mvc.perform(post("/api/auth/register").with(csrf()).contentType(APPLICATION_JSON)
                .content(value)).andExpect(status().isCreated());
        mvc.perform(post("/api/auth/register").with(csrf()).contentType(APPLICATION_JSON)
                .content(registration(name.toUpperCase(), UUID.randomUUID().toString())))
                .andExpect(status().isConflict());
        mvc.perform(post("/api/auth/login").with(csrf()).param("username", name)
                .param("password", "incorrect")).andExpect(status().isUnauthorized());
    }

    @Test void requiresCsrfAndRejectsUnexpectedProperties() throws Exception {
        var value = registration(username(), UUID.randomUUID().toString());
        mvc.perform(post("/api/auth/register").contentType(APPLICATION_JSON).content(value))
                .andExpect(status().isForbidden());
        mvc.perform(post("/api/auth/register").with(csrf()).contentType(APPLICATION_JSON)
                .content(value.replace("}", ",\"admin\":true}"))).andExpect(status().isBadRequest());
    }
}
