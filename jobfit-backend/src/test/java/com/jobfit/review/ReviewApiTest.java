package com.jobfit.review;

import com.jobfit.ApiTest;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.ResultActions;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class ReviewApiTest extends ApiTest {
    private static final String OPTIONS = "/api/review/options";
    private static final String CALL = "/api/review/analysis";
    private static final String HEADER = "X-JobFit-Review-Version";
    private static final ReviewPrompt RELEASE = ReviewPrompt.serving(new MockEnvironment());
    private static final String REVISION = ReviewModel.Model.PLUS.id + "/" + RELEASE.version + "/" + RELEASE.digest;
    private static final String VALID = """
            {"confirmed":true,"source":"description","posting":"负责 Redis 缓存。","resume":"团队采用 Redis 存储数据。"}
            """;
    private static final String ANSWER = """
            {"items":[{"job":1,"point":"Redis 缓存","refs":[1],"status":"boundary","action":"scope","anchor":""}]}
            """;

    @MockitoBean ReviewModel client;
    @MockitoSpyBean ReviewAccess access;

    private ResultActions submit(MockHttpSession session, String body) throws Exception {
        return mvc.perform(post(CALL).session(session).with(csrf()).header(HEADER, REVISION)
                .contentType(APPLICATION_JSON).content(body));
    }

    @Test void staleMissingOrAmbiguousReleaseNeverSpendsAllowanceOrContactsModel() throws Exception {
        var session = newUser();
        doReturn(true).when(access).allowed(anyLong());
        for (var values : List.of(List.<String>of(), List.of("other/" + RELEASE.version + "/" + RELEASE.digest),
                List.of(REVISION.replace(RELEASE.version.name(), "archived")), List.of(REVISION + "f"),
                List.of(REVISION, REVISION))) {
            var request = post(CALL).session(session).with(csrf()).contentType(APPLICATION_JSON).content(VALID);
            values.forEach(value -> request.header(HEADER, value));
            mvc.perform(request).andExpect(status().isConflict());
        }
        mvc.perform(get(OPTIONS).session(session)).andExpect(jsonPath("$.remaining").value(12));
        verifyNoInteractions(client);
    }

    @Test void needsDeliberateActivationAccountAndReadableFile(@TempDir Path temp) throws Exception {
        var key = temp.resolve("test");
        Files.writeString(key, "dummy-example-token");
        var env = new MockEnvironment().withProperty("DASHSCOPE_API_KEY", "dummy-example-token")
                .withProperty("JOBFIT_AI_KEY_FILE", key.toString()).withProperty("JOBFIT_AI_ACCOUNT_IDS", "7,9");
        assertFalse(new ReviewAccess(env).allowed(7));
        env.setProperty("JOBFIT_AI_ENABLED", "true");
        var on = new ReviewAccess(env);
        assertTrue(on.allowed(7));
        assertFalse(on.allowed(8));
        assertTrue(on.allowed(9));
        for (var bad : List.of("*", "0", "all", "7,", "7,8,-9", "", "07", "1, 7")) {
            env.setProperty("JOBFIT_AI_ACCOUNT_IDS", bad);
            assertFalse(new ReviewAccess(env).allowed(7));
        }
        Files.writeString(key, "");
        assertFalse(on.allowed(7));
    }

    @Test void anonymousAndUnlistedRequestsCannotUseTheModel() throws Exception {
        mvc.perform(get(OPTIONS)).andExpect(status().isUnauthorized());
        mvc.perform(post(CALL).with(csrf()).contentType(APPLICATION_JSON).content(VALID))
                .andExpect(status().isUnauthorized());
        var session = newUser();
        mvc.perform(get(OPTIONS).session(session)).andExpect(status().isOk())
                .andExpect(jsonPath("$.available").value(false)).andExpect(jsonPath("$.model").value(""));
        submit(session, VALID).andExpect(status().isForbidden());
        verifyNoInteractions(client);
    }

    @Test void rejectsCsrfExtraFieldsContactsAndNoConsentBeforeCharging() throws Exception {
        var session = newUser();
        doReturn(true).when(access).allowed(anyLong());
        mvc.perform(post(CALL).session(session).contentType(APPLICATION_JSON).content(VALID))
                .andExpect(status().isForbidden());
        for (var bad : List.of(VALID + " ".repeat(ReviewInput.MAX_BYTES), VALID.replace("true", "false"),
                VALID.replace("Redis", "demo@example.invalid"), VALID.replace("true", "true,\"cv\":\"unselected\""),
                VALID.replace("description", "unknown"), VALID.replace("团队", "手机号13800138000"),
                VALID.replace("true", "true,\"confirmed\":true"))) {
            submit(session, bad).andExpect(status().isBadRequest()).andExpect(content().string(
                    org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("example.invalid"))));
        }
        mvc.perform(get(OPTIONS).session(session)).andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(RELEASE.version.name()))
                .andExpect(jsonPath("$.digest").value(RELEASE.digest))
                .andExpect(jsonPath("$.remaining").value(12));
        verifyNoInteractions(client);
    }

    @Test void metadataOrRedactionAloneCannotSpendQuota() throws Exception {
        var account = newUser();
        doReturn(true).when(access).allowed(anyLong());
        String header = "职位　课程助理\n类型　实习\n学历　本科";
        for (String body : List.of(
                VALID.replace("负责 Redis 缓存。", header.replace("\n","\\n")),
                VALID.replace("description", "summary").replace("负责 Redis 缓存。", "职位　课程助理"),
                VALID.replace("description", "summary").replace("负责 Redis 缓存。", "类型　实习\\n技能标签　［已隐去］、［已隐去］"),
                VALID.replace("团队采用 Redis 存储数据。", "［已隐去］\\n[邮箱已隐藏] ｜ [手机号已隐藏]"),
                VALID.replace("负责 Redis 缓存。", "［已隐去］。"))) {
            submit(account, body).andExpect(status().isBadRequest())
                    .andExpect(content().string(org.hamcrest.Matchers.containsString("请补充可核对")));
        }
        mvc.perform(get(OPTIONS).session(account)).andExpect(jsonPath("$.remaining").value(12));
        verifyNoInteractions(client);
    }

    @Test void returnsOnlyVerifiedReferencesAndTracksEachAccountSeparately() throws Exception {
        var first = newUser();
        var second = newUser();
        doReturn(true).when(access).allowed(anyLong());
        when(client.generate(any(), any(), any())).thenAnswer(call -> {
            ReviewInput input = call.getArgument(0);
            ReviewPrompt prompt = call.getArgument(1);
            return new ReviewModel.Result(ReviewModel.State.OK, 42, 24, prompt.verify(input, ANSWER));
        });
        submit(first, VALID).andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(RELEASE.version.name()))
                .andExpect(jsonPath("$.digest").value(RELEASE.digest))
                .andExpect(jsonPath("$.advice.items[0].status").value("boundary"))
                .andExpect(jsonPath("$.advice.items[0].evidence[0].number").value(1))
                .andExpect(jsonPath("$.advice.items[0].evidence[0].start").value(0))
                .andExpect(jsonPath("$.advice.items[0].evidence[0].text").doesNotExist())
                .andExpect(jsonPath("$.advice.items[0].point").value("Redis 缓存"))
                .andExpect(jsonPath("$.advice.items[0].tip").value(org.hamcrest.Matchers.containsString("分工")))
                .andExpect(jsonPath("$.advice.score").doesNotExist())
                .andExpect(jsonPath("$.remaining").value(11));
        submit(first, VALID).andExpect(status().isTooManyRequests());
        mvc.perform(get(OPTIONS).session(second)).andExpect(jsonPath("$.remaining").value(12));
        verify(client, times(1)).generate(any(), any(), any());
    }

    @Test void noAutomaticRetriesWhenProviderTimesOut() throws Exception {
        var session = newUser();
        doReturn(true).when(access).allowed(anyLong());
        when(client.generate(any(), any(), any())).thenReturn(ReviewModel.Result.failed(ReviewModel.State.TIMEOUT));
        submit(session, VALID).andExpect(status().isBadGateway())
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.containsString("未自动重试")));
        mvc.perform(get(OPTIONS).session(session)).andExpect(jsonPath("$.remaining").value(11));
        verify(client, times(1)).generate(any(), any(), any());
    }

    @Test void noFallbackModelTextWhenCitationOrOutputCannotBeChecked() throws Exception {
        var session = newUser();
        doReturn(true).when(access).allowed(anyLong());
        when(client.generate(any(), any(), any())).thenReturn(ReviewModel.Result.failed(ReviewModel.State.UNSAFE));
        submit(session, VALID).andExpect(status().isBadGateway())
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.containsString("核对原句")))
                .andExpect(jsonPath("$.advice").doesNotExist());
        verify(client, times(1)).generate(any(), any(), any());
    }
}
