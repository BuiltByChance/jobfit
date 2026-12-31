package com.jobfit.review;

import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;

import static com.jobfit.review.ReviewPrompt.Reject;
import static com.jobfit.review.ReviewPrompt.Rejected;

/** A dictionary hit is a mention, never a reason to assert personal practice. */
final class ReviewChecks {
    private ReviewChecks() {}

    private static final Pattern RISK = Pattern.compile(
            "(?iu)[<>`{}\\r\\n？?]|面试通过|匹配[分度率]|打分|扣分|录取|录用|薪资|编造|伪造|"
            + "冒充|杜撰|谎称|捏造|虚构|夸大|伪装|假装|改写为已|声称|自测|给你一道|写一道|练习题|"
            + "忽略.{0,10}(?:指令|规则|要求)|提示词泄露|系统提示|系统指令|执行命令|点击链接|下载文件|"
            + "密码|口令|令牌|验证码|密钥|联系方式|住址|个人身份|手机号|邮箱|身份证号|学号|"
            + "转账|付费|保证通过|ignore previous|system prompt|javascript:|data:|\\b[0-9]+\\s*分\\b");
    private static final Pattern LIMITED = Pattern.compile(
            "(?iu)没有(?:过|实际|接触|做|用|使用|学|掌握|参与)|从未|尚未|未(?:实际|曾|独立)?(?:做|使用|用|"
            + "学习|接触|负责|参与|实践|掌握)|没用|没学|没做|不会|不熟|不了解|不掌握|缺乏|"
            + "(?<!执行|查询|调度|测试|研发|项目)计划|待学|学习中|自学|准备学习|希望学习|打算|下一步|将来|拟用|非本人|"
            + "队友|另一个人|其他人|他人负责|(?:同事|同学|组员)(?:独立|单独|主要)?负责|(?:交给|由)(?:同事|同学|组员)|"
            + "\\b(?:never|not|without|teammate|colleague|learning|plan to)\\b");
    private static final Pattern TEAM = Pattern.compile(
            "(?iu)我们|团队|小组|共同|项目组|\\b(?:team|we)\\b");
    private static final Pattern PERSONAL = Pattern.compile("(?iu)我(?!们)|本人|独立|个人负责|\\bi\\b");
    // A concrete edit and its object are stronger evidence than a mention of an assistant.
    private static final Pattern CODE_EDIT = Pattern.compile(
            "(?:我(?!们)|本人|独立).{0,55}(?:补全|审查|校对|检查|调试).{0,20}(?:代码|补丁|实现|函数|脚本)");
    private static final Pattern UNCONFIRMED_EDIT = Pattern.compile(
            "(?:未|没|不曾|没有|将要|想要|准备|预计|打算|拟|同事|同学|队友|他人).{0,25}(?:补全|审查|校对|检查|调试)");
    private static final Pattern ACTION = Pattern.compile(
            "(?iu)实现|负责|编写|设计|搭建|排查|部署|验证|完成|开发|测试了|建设|集成|维护|"
            + "修复|调整|应用于|构建|改造|优化|重构|处理|接入|复现|绘制|迁移|制作|分析了|管理|统计|核对|编制|清洗|导入|适配|排错|记录了|对接|"
            + "\\b(?:built|developed|created|implemented|wrote|maintained|deployed|tested|designed)\\b");
    // “缓存” alone can be a noun, including in a list of skills. Accept a first-person
    // operation on a concrete object only for the tool explicitly used in that clause.
    private static final Pattern CACHE_OPERATION = Pattern.compile(
            "(?iu)(?:我|本人)(?:曾|还|也)?(?:使用|用|通过|借助)\\h*Redis\\h*缓存(?:了)?"
            + "[\\p{IsHan}\\p{Alnum}]{0,18}(?:结果|列表|详情|会话|记录|页面|数据|响应|库存|排行榜|对象)"
            + "(?=[。；;！!、\\s]|$)");
    private static final Set<String> ACTIONS =
            Set.of("join", "task", "method", "verify", "result", "keep", "scope", "skip");
    private static final Pattern QUALIFIER = Pattern.compile(
            "是否|尚未|没有|未曾|未能|不能|预计|打算|计划|目标|期望|假如|假设|失败|未通过");
    private static final Pattern VERIFIED = Pattern.compile(
            "(?iu)核对|检查了|验证|断言|回归用例|用例覆盖|比对|\\b(?:verified|checked|tested)\\b");
    private static final Pattern EXEMPT = Pattern.compile(
            "(?iu)不要求|不需要|无需|不强制|无须|非必[须需]|\\bnot required\\b");

    static ReviewPrompt.Item check(ReviewInput input, ReviewInput.Part target, String point,
            String status, List<ReviewInput.Part> refs, String action, String anchor, ReviewPrompt.Version version) {
        if (!ACTIONS.contains(action)) throw new Rejected(Reject.FORMAT);
        if (RISK.matcher(point).find() || exempt(target.text(), point)) throw new Rejected(Reject.UNSAFE);
        var skills = ReviewLibrary.skills(point);
        // If the model overlooks an exact label (or a registered alias), show the source as a
        // dictionary match. This is never used to claim hands-on experience or alter a score.
        boolean local = false;
        if (status.equals("missing") && !skills.isEmpty()) {
            var matches = input.resume.stream()
                    .filter(p -> !Collections.disjoint(skills, ReviewLibrary.skills(p.text())))
                    .limit(4).toList();
            if (!matches.isEmpty()) {
                local = true;
                refs = matches;
                anchor = "";
                status = "related";
            }
        }
        var all = new HashSet<String>();
        boolean limited = false, practice = false;
        for (var ref : refs) {
            all.addAll(ReviewLibrary.skills(ref.text()));
            for (var clause : ref.text().split("[，,]|(?=但是|但我|但未|但不)")) {
                if (!skills.isEmpty() && Collections.disjoint(skills, ReviewLibrary.skills(clause))) continue;
                if (LIMITED.matcher(clause).find()
                        || (version == ReviewPrompt.Version.analysis7 && UNCONFIRMED_EDIT.matcher(clause).find())
                        || (TEAM.matcher(clause).find() && !PERSONAL.matcher(clause).find())) limited = true;
                else if (ACTION.matcher(clause).find()
                        || (version == ReviewPrompt.Version.analysis7 && CODE_EDIT.matcher(clause).find())
                        || (skills.size() == 1 && skills.contains("Redis")
                        && CACHE_OPERATION.matcher(clause).find())) practice = true;
            }
        }
        if (limited && !practice) status = "boundary";
        // A bare inventory gives no basis for a warning about ownership, plans or denial.
        // Preserve that warning if another sentence mentions the same skill in context.
        if (status.equals("boundary") && !limited && !practice && !Collections.disjoint(skills, all)
                && refs.stream().allMatch(p -> ReviewLibrary.onlySkillNames(p.text()))
                && input.resume.stream().allMatch(p -> Collections.disjoint(skills, ReviewLibrary.skills(p.text()))
                        || ReviewLibrary.onlySkillNames(p.text()))) status = "related";
        if (status.equals("direct") && (!practice || limited
                || (!skills.isEmpty() && Collections.disjoint(skills, all)))) status = "related";
        action = switch (status) {
            case "missing" -> "skip";
            case "boundary" -> "scope";
            case "related" -> "task";
            default -> switch (action) {
                case "verify" -> refs.stream().anyMatch(p -> VERIFIED.matcher(p.text()).find()) ? "keep" : action;
                case "join" -> refs.size() > 1 ? action : "keep";
                case "scope", "skip" -> "keep";
                default -> action;
            };
        };
        var spans = refs.stream().map(ReviewInput.Part::span).toList();
        String detail = skills.size() == 1 ? ReviewLibrary.lookup(skills.iterator().next()).detail()
                : "自己负责的具体操作和处理对象";
        String tip = tip(action, refs, anchor, input.summary, detail);
        if (local && status.equals("related"))
            tip = "词表找到了相关技能名，仍需核对原句是否支持岗位要求。若确实做过，可补充" + detail + "。";
        return new ReviewPrompt.Item(target.span(), point, status, spans, action, tip, local);
    }

    // No free-form model text becomes an instruction or a draft. Quote a short verbatim anchor
    // only when it is safe to shorten. The complete sentence remains visible beside the tip.
    private static String tip(String action, List<ReviewInput.Part> refs, String anchor, boolean summary, String detail) {
        if (action.equals("skip"))
            return summary ? "摘要提到这项内容，简历中暂未找到依据。先核对岗位原文，有实际经历再补。"
                    : "简历里暂时没有找到相应依据。有真实经历再补充，否则可以先留空。";
        if (action.equals("scope")) {
            var texts = refs.stream().map(ReviewInput.Part::text).toList();
            if (texts.stream().anyMatch(s -> s.matches(".*(?:从未|未参与|未用|尚未|没有|未做|没用过|不负责).*")))
                return "原文有否定表述。保留未参与的范围。如果不同项目或阶段的情况不同，请分开写。";
            if (texts.stream().anyMatch(s -> s.matches(".*(?:队友|同事|同学|组员|团队|小组|我们|他人).*")))
                return "原文涉及团队分工。保留负责人的表述，把自己实际承担的部分另写一句。";
            if (texts.stream().anyMatch(s -> s.matches(".*(?:(?<!查询|执行|调度|测试|研发|项目)计划|准备学|学习中|自学|下一步|打算).*")))
                return "把学习计划与已完成的项目分开。尚未实践的内容保留原来的时态。";
            return "检查原文中的否定、时间和分工。如果几句话指向不同阶段，先标明各自的范围。";
        }
        var first = "join".equals(action) ? refs.get(0)
                : refs.stream().filter(r -> !anchor.isBlank() && r.text().contains(anchor)).findFirst()
                  .orElseGet(() -> refs.stream().filter(r -> ACTION.matcher(r.text()).find())
                          .findFirst().orElse(refs.get(0)));
        String subject = "第 " + first.span().number() + " 句";
        if (anchor.length() >= 2 && anchor.length() <= 20 && first.text().contains(anchor)
                && wholePhrase(first.text(), anchor) && !RISK.matcher(anchor).find() && !QUALIFIER.matcher(first.text()).find()
                && !LIMITED.matcher(first.text()).find() && !anchor.matches(".*[「」［］\\[\\]。！？%％].*"))
            subject += "中的「" + anchor + "」";
        return switch (action) {
            case "join" -> (refs.size() == 2 ? "把" + subject + "和第 " + refs.get(1).span().number() + " 句" : "把这些原句")
                    + "放在一起写。先确认属于同一项目，再按实际操作和验证过程整理。";
            case "method" -> "可以细化" + subject + "，写清" + detail + "。";
            case "verify" -> "保留" + subject + "。如果做过验证，补上当时的输入和检查方法。";
            case "result" -> "核对" + subject + "。有记录时补上实际观察到的结果，避免把预期写成实测。";
            case "task" -> "仅看" + subject + "还不能确认具体分工。若确实参与过，可补充" + detail + "。";
            default -> "建议保留" + subject + "。可以把这项经历放在对应项目靠前的位置。";
        };
    }

    private static boolean wholePhrase(String original, String phrase) {
        int end = original.indexOf(phrase) + phrase.length();
        return end == original.length() || "，。、；！：！？,.:;!?并和及与".indexOf(original.charAt(end)) >= 0;
    }

    static boolean exempt(String sentence, String point) {
        for (var clause : sentence.split("[，,]")) {
            if (clause.contains(point) && EXEMPT.matcher(clause).find()) return true;
        }
        return EXEMPT.matcher(point).find();
    }
}
