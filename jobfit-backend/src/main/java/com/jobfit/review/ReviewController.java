package com.jobfit.review;

import com.jobfit.account.Accounts;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.security.Principal;
import java.time.Instant;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Semaphore;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/review")
class ReviewController {
    private static final Logger LOG = LoggerFactory.getLogger(ReviewController.class);
    private final ReviewAccess access;
    private final Accounts accounts;
    private final ReviewAllowance allowance;
    private final ReviewModel model;
    private final ReviewPrompt prompt;
    private final Set<Long> active = ConcurrentHashMap.newKeySet();
    private final Semaphore parallel = new Semaphore(2);

    ReviewController(ReviewAccess access, Accounts accounts, ReviewAllowance allowance, ReviewModel model,
                     Environment env) {
        this.access = access;
        this.accounts = accounts;
        this.allowance = allowance;
        this.model = model;
        this.prompt = ReviewPrompt.serving(env);
    }

    record Options(boolean available, String model, String version, String digest, int remaining) {}
    record Reply(ReviewPrompt.Advice advice, String model, String version, String digest, int remaining) {}

    @GetMapping("/options")
    Options options(Principal principal) {
        long id = accounts.current(principal).id();
        if (!access.allowed(id)) return new Options(false, "", "", "", 0);
        return new Options(true, access.model.id, prompt.version.name(), prompt.digest,
                allowance.remaining(id, access.limits, Instant.now()));
    }

    @PostMapping(value = "/analysis", consumes = MediaType.APPLICATION_JSON_VALUE)
    Reply analyze(HttpServletRequest request, Principal principal) {
        long id = accounts.current(principal).id();
        if (!access.allowed(id)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "当前账号未开通 AI 分析，本地对照仍可用");
        }
        // Reject stale previews before parsing either text or reserving any of the user's daily allowance.
        String expected = access.model.id + "/" + prompt.version.name() + "/" + prompt.digest;
        var revisions = request.getHeaders("X-JobFit-Review-Version");
        if (!revisions.hasMoreElements() || !expected.equals(revisions.nextElement()) || revisions.hasMoreElements()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "AI 分析版本已更新，本次未调用模型或扣减额度。请核对新版本后重新确认。");
        }
        ReviewInput input;
        try {
            if (request.getContentLengthLong() > ReviewInput.MAX_BYTES) throw new IllegalArgumentException();
            input = ReviewInput.parse(request.getInputStream().readNBytes(ReviewInput.MAX_BYTES + 1));
        } catch (ReviewInput.PrivateInfo ex) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请先移除联系方式、个人标识或密钥，再确认发送");
        } catch (ReviewInput.InsufficientContent ex) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请补充可核对的简历内容和岗位职责或任职要求");
        } catch (IOException | IllegalArgumentException ex) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请检查两份材料的内容、长度和发送确认");
        }
        if (!active.add(id)) throw busy();
        try {
            if (!parallel.tryAcquire()) throw busy();
            try {
                int left = allowance.reserve(id, access.limits, Instant.now());
                long started = System.nanoTime();
                var result = model.generate(input, prompt, access.model);
                LOG.info("review model={} version={} template={} result={} ms={} inputTokens={} outputTokens={}",
                        access.model.id, prompt.version, prompt.digest, result.state(),
                        (System.nanoTime() - started) / 1_000_000, result.inputTokens(), result.outputTokens());
                if (result.state() != ReviewModel.State.OK || result.advice() == null) {
                    String message = switch (result.state()) {
                        case TIMEOUT, LIMIT, CONNECTION, ACCESS, UPSTREAM, NO_KEY ->
                                "模型暂时不可用，已保留本地建议。此请求未自动重试";
                        default -> "这次未得到能核对原句的分析，已保留本地建议";
                    };
                    throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, message);
                }
                return new Reply(result.advice(), access.model.id, prompt.version.name(), prompt.digest, left);
            } finally {
                parallel.release();
            }
        } finally {
            active.remove(id);
        }
    }

    private static ResponseStatusException busy() {
        return new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, "正在分析其他材料，请稍后再试");
    }
}
