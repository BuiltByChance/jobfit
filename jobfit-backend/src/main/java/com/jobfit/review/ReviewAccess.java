package com.jobfit.review;

import java.util.Arrays;
import java.util.Set;
import java.util.stream.Collectors;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;

/** Independent opt-in. A developer's unrelated API environment variables never enable paid traffic. */
@Configuration(proxyBeanMethods = false)
class ReviewAccess {
    private final Set<Long> accounts;
    private final String keyFile;
    final ReviewModel.Model model;
    final ReviewAllowance.Limits limits;

    ReviewAccess(Environment env) {
        if (!"true".equals(env.getProperty("JOBFIT_AI_ENABLED"))) {
            accounts = Set.of();
            keyFile = "";
            model = ReviewModel.Model.PLUS;
            limits = new ReviewAllowance.Limits(12, 60);
            return;
        }
        keyFile = env.getProperty("JOBFIT_AI_KEY_FILE", "");
        String ids = env.getProperty("JOBFIT_AI_ACCOUNT_IDS", "").strip();
        accounts = ids.matches("[1-9][0-9]{0,17}(,[1-9][0-9]{0,17}){0,49}")
                ? Arrays.stream(ids.split(",")).map(Long::valueOf).collect(Collectors.toUnmodifiableSet())
                : Set.of();
        model = ReviewModel.Model.valueOf(env.getProperty("JOBFIT_AI_MODEL", "PLUS"));
        limits = new ReviewAllowance.Limits(env.getProperty("JOBFIT_AI_PER_USER", Integer.class, 12),
                env.getProperty("JOBFIT_AI_PER_SITE", Integer.class, 60));
    }

    boolean allowed(long id) {
        return accounts.contains(id) && !QwenClient.readSecret(keyFile).isEmpty();
    }

    @Bean
    ReviewModel reviewModel() {
        return new QwenClient(() -> QwenClient.readSecret(keyFile));
    }
}
