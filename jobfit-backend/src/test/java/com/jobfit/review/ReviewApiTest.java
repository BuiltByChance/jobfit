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
    private static final String CALL = "/api/review/question";
    private static final String VALID = """
            {"confirmed":true,"skill":"Redis","kind":"optional","clues":[{"signal":"team","topic":"开发"}]}
            """;
    private static final String ANSWER = """
            {"focus":"缓存","scene":"商品页面先读取库存，再变更练习库中的库存数。",
             "question":"怎样比较缓存命中与未命中时的库存读值？",
             "check":"记录两次读取的数值和练习库中对应的库存数。"}
            """;

    @MockitoBean ReviewModel client;
    @MockitoSpyBean ReviewAccess access;

    private ResultActions submit(MockHttpSession session, String body) throws Exception {
        return mvc.perform(post(CALL).session(session).with(csrf()).contentType(APPLICATION_JSON).content(body));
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

    @Test void rejectsCsrfRawTextAndContradictionsBeforeCharging() throws Exception {
        var session = newUser();
        doReturn(true).when(access).allowed(anyLong());
        mvc.perform(post(CALL).session(session).contentType(APPLICATION_JSON).content(VALID))
                .andExpect(status().isForbidden());
        for (var bad : List.of(VALID + " ".repeat(2048), VALID.replace("true", "false"), VALID.replace("Redis", "demo@example.invalid"),
                VALID.replace("true", "true,\"cv\":\"raw\""), VALID.replace("optional", "exempt"),
                VALID.replace("team", "negative").replace("]"," ,{\"signal\":\"practice\",\"topic\":\"维护\"}]"))) {
            submit(session, bad).andExpect(status().isBadRequest()).andExpect(content().string(
                    org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("example.invalid"))));
        }
        mvc.perform(get(OPTIONS).session(session)).andExpect(status().isOk())
                .andExpect(jsonPath("$.remaining").value(12));
        verifyNoInteractions(client);
    }

    @Test void returnsOnlyValidatedExerciseAndTracksEachAccountSeparately() throws Exception {
        var first = newUser();
        var second = newUser();
        doReturn(true).when(access).allowed(anyLong());
        when(client.generate(any(), any(), any())).thenAnswer(call -> {
            ReviewInput input = call.getArgument(0);
            ReviewPrompt prompt = call.getArgument(1);
            return new ReviewModel.Result(ReviewModel.State.OK, 42, 24, prompt.verify(input, ANSWER));
        });
        submit(first, VALID).andExpect(status().isOk())
                .andExpect(jsonPath("$.advice.verdict").value("team"))
                .andExpect(jsonPath("$.advice.evidence[0]").value("E1"))
                .andExpect(jsonPath("$.advice.guide").value("cache"))
                .andExpect(jsonPath("$.advice.check").value("记录两次读取的数值和练习库中对应的库存数。"))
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
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.containsString("未通过核对")))
                .andExpect(jsonPath("$.advice").doesNotExist());
        verify(client, times(1)).generate(any(), any(), any());
    }
}
