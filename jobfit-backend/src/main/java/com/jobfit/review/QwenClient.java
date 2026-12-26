package com.jobfit.review;

import com.fasterxml.jackson.databind.JsonNode;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.function.Supplier;
import java.util.regex.Pattern;

import static com.jobfit.review.ReviewInput.JSON;

/** Send exactly one typed request to the Beijing endpoint. Never log headers, payloads or error bodies. */
final class QwenClient implements ReviewModel {
    private static final URI ENDPOINT = URI.create(
            "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions");
    private static final Pattern TOKEN = Pattern.compile("[!-~]{12,512}");
    private final Supplier<String> secret;
    private final HttpClient client;

    QwenClient(Supplier<String> secret) {
        this.secret = secret;
        client = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1)
                .connectTimeout(Duration.ofSeconds(5)).proxy(HttpClient.Builder.NO_PROXY)
                .followRedirects(HttpClient.Redirect.NEVER).build();
    }

    static String readSecret(String file) {
        if (file == null || file.isBlank()) return "";
        try {
            var path = Path.of(file);
            if (!path.isAbsolute() || !Files.isRegularFile(path) || Files.size(path) > 514) return "";
            String token = Files.readString(path, StandardCharsets.US_ASCII).strip();
            return valid(token) ? token : "";
        } catch (IOException | IllegalArgumentException | SecurityException ignored) {
            return "";
        }
    }

    private static boolean valid(String token) {
        return token != null && TOKEN.matcher(token).matches();
    }

    @Override
    public Result generate(ReviewInput input, ReviewPrompt prompt, Model model) {
        try {
            String key = secret.get();
            if (!valid(key)) return Result.failed(State.NO_KEY);
            byte[] json = JSON.writeValueAsBytes(prompt.request(input, model.id));
            var request = HttpRequest.newBuilder(ENDPOINT)
                    .timeout(Duration.ofSeconds(20))
                    .header("Content-Type", "application/json")
                    .header("Authorization", "Bearer " + key)
                    .POST(HttpRequest.BodyPublishers.ofByteArray(json)).build();
            var response = client.send(request, HttpResponse.BodyHandlers.ofByteArray());
            return evaluate(response.statusCode(), response.body(), input, prompt);
        } catch (HttpTimeoutException ignored) {
            return Result.failed(State.TIMEOUT);
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
            return Result.failed(State.CONNECTION);
        } catch (IOException | RuntimeException ignored) {
            return Result.failed(State.CONNECTION);
        }
    }

    static Result evaluate(int status, byte[] body, ReviewInput input, ReviewPrompt prompt) {
        if (status == 401 || status == 403) return Result.failed(State.ACCESS);
        if (status == 429) return Result.failed(State.LIMIT);
        if (status != 200) return Result.failed(State.UPSTREAM);
        if (body == null || body.length > 32768) return Result.failed(State.RESPONSE);
        try {
            var root = JSON.readTree(body);
            int in = tokens(root.at("/usage/prompt_tokens"));
            int out = tokens(root.at("/usage/completion_tokens"));
            var choice = root.at("/choices/0");
            if (!"stop".equals(choice.path("finish_reason").textValue())
                    || !choice.at("/message/content").isTextual()) {
                return new Result(State.RESPONSE, in, out, null);
            }
            try {
                var verified = prompt.verify(input, choice.at("/message/content").textValue());
                return new Result(State.OK, in, out, verified);
            } catch (ReviewPrompt.Rejected ex) {
                return new Result(State.valueOf(ex.reason.name()), in, out, null);
            }
        } catch (IOException | RuntimeException ignored) {
            return Result.failed(State.RESPONSE);
        }
    }

    private static int tokens(JsonNode data) {
        return data.isIntegralNumber() && data.canConvertToInt() && data.intValue() >= 0 ? data.intValue() : 0;
    }
}
