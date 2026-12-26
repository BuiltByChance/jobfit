package com.jobfit.review;

interface ReviewModel {
    enum Model {
        FLASH("qwen3.7-flash-2026-07-15"),
        PLUS("qwen3.7-plus-2026-05-26");

        final String id;
        Model(String id) {
            this.id = id;
        }
    }

    enum State {
        OK, NO_KEY, TIMEOUT, CONNECTION, ACCESS, LIMIT, UPSTREAM, RESPONSE,
        FORMAT, VERDICT, CITATION, GUIDE, QUESTION, SCENE, CHECK, OFF_TOPIC, ASSUMPTION, UNSAFE
    }

    record Result(State state, int inputTokens, int outputTokens, ReviewPrompt.Advice advice) {
        static Result failed(State state) {
            return new Result(state, 0, 0, null);
        }
    }

    Result generate(ReviewInput input, ReviewPrompt prompt, Model model);
}
