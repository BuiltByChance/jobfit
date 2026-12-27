package com.jobfit.review;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;

/** The model sees numbered excerpts. Evidence cards always cite the original, unsplit sentence. */
record ReviewRequirement(ReviewInput.Part source, String text) {
    private static final Pattern TWO_PARTS = Pattern.compile("([^，,]{2,48})[，,]\\h*([^，,]{2,48})");
    private static final Pattern BONUS = Pattern.compile(
            "(?:有过|有|具有|具备|拥有|熟悉|掌握|了解|参与过|使用过|做过)(.{2,40}?)(?:优先(?:考虑)?|更佳|可?加分(?:项)?)[。；;！!]?");
    private static final Pattern UNFINISHED = Pattern.compile("(?:或者?|与|和|及|以及|、)$");
    private static final Pattern GENERIC = Pattern.compile(
            "(?:相关|一定|丰富|实际|同类|类似|工作|开发|项目|实践|实操|行业|岗位|实习|实战|专业|领域)*经验者?");

    // Whitelist only unqualified standalone waivers. A contrast, condition or second
    // requirement can change their scope and must remain available to the model.
    private static final Pattern WAIVER = Pattern.compile(
            "(?:不要求|不需要|无需|无须|不强制)(?!.*(?:但|需|仍|要|只|除|如果|则|须|可以|即可|掌握|熟悉|负责|精通|具备))"
            + "[^，,、：:；;。!！?？]{1,44}[。；;！!]?");

    static List<ReviewRequirement> from(ReviewInput input, boolean separateCriteria) {
        if (input.summary || !separateCriteria) return original(input);
        var entries = new ArrayList<ReviewRequirement>();
        for (var source : input.posting) {
            String line = source.text();
            if (waived(line)) continue;
            var pair = TWO_PARTS.matcher(line);
            if (pair.matches()) {
                String task = pair.group(1).strip();
                String bonus = pair.group(2).strip();
                if (waived(task) && !ReviewChecks.exempt(bonus, bonus)) {
                    entries.add(new ReviewRequirement(source, bonus));
                    continue;
                }
                if (waived(bonus) && !UNFINISHED.matcher(task).find() && !ReviewChecks.exempt(task, task)) {
                    entries.add(new ReviewRequirement(source, task));
                    continue;
                }
                if (independent(task, bonus)) {
                    entries.add(new ReviewRequirement(source, task));
                    entries.add(new ReviewRequirement(source, bonus));
                    continue;
                }
            }
            entries.add(new ReviewRequirement(source, line));
        }
        return entries.isEmpty() ? original(input) : entries;
    }

    private static List<ReviewRequirement> original(ReviewInput input) {
        return input.posting.stream().map(p -> new ReviewRequirement(p, p.text())).toList();
    }

    private static boolean waived(String text) {
        return text.length() <= 48 && WAIVER.matcher(text).matches();
    }

    // Leave incomplete alternatives and “有相关经验优先” in their original context.
    private static boolean independent(String task, String bonus) {
        var match = BONUS.matcher(bonus);
        return task.length() >= 2 && !UNFINISHED.matcher(task).find() && match.matches()
                && !GENERIC.matcher(match.group(1).strip()).matches()
                && !ReviewChecks.exempt(task, task) && !ReviewChecks.exempt(bonus, bonus);
    }

    @Override public String toString() { return source.span().toString(); }
}
