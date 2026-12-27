package com.jobfit.review;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;

/** Only two deliberately confirmed, edited texts. No file, account fields or database lookup. */
final class ReviewInput {
    static final int MAX_BYTES = 96 * 1024;
    static final ObjectMapper JSON = new ObjectMapper()
            .enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
    private static final Pattern SECTION = Pattern.compile("[^\\n。；！？!?;]+[。；！？!?;]*");
    private static final Pattern PRIVATE = Pattern.compile(
            "(?iu)@|\\[at]|\\(at\\)|(?:https?|ftp)://|www\\.|(?:github|gitee|gitlab|linkedin)\\.(?:com|cn)/"
            + "|(?:姓名|姓\\h*名|联系人|电话|座机|手机|微信号?|电子邮件|邮箱|地址|籍贯|出生日期|证件号|学号|"
            + "工号|QQ|联系方式|身份证号?|院校|公司名称|所在公司|工作单位|项目名称|真实姓名|密码|密钥|"
            + "\\b(?:name|phone|email|mobile|address|wechat|token|password|api[-_ ]?key))\\h*[:=]\\h*+"
            + "(?!\\[(?:已隐去|[^\\]\\r\\n]{1,8}已隐藏)])[^，。,;\\n|\\s]"
            + "|(?:微信号?|联系我|QQ|电话|手机|学号|工号|wechat|tel\\b)\\h*[a-z0-9_+-]{4,}"
            + "|\\b(?:sk|ghp|github_pat|AKID)[_-][a-z0-9_-]{8,}|[\\p{Cf}\\p{Cs}\\p{Zl}\\p{Zp}]"
            + "|[\\p{Cc}&&[^\\n\\t]]");
    private static final Pattern NUMBER = Pattern.compile(
            "(?<!\\d)(?:\\+?\\d{1,3}[ .-])?(?:\\(?\\d{2,4}\\)?[ .-])?\\d(?:[ .()-]?\\d){6,17}[xX]?(?!\\d)");
    private static final Pattern DATES = Pattern.compile(
            "(?:19|20)\\d{2}[.-](?:0?[1-9]|1[0-2])\\h*-\\h*(?:19|20)\\d{2}[.-](?:0?[1-9]|1[0-2])");
    private static final Pattern MASK = Pattern.compile("［已隐去］|\\[(?:邮箱|证件号|手机号)已隐藏]");
    private static final Pattern WORD = Pattern.compile("[\\p{L}\\p{N}]");
    private static final Pattern HEADER = Pattern.compile(
            "(?:职位|类型|学历)(?:\\h+.*)?|(?:(?:任职要求|岗位职责|职位名称)提到|技能标签)[、，,\\h]*");

    // Offsets are UTF-16 in both Java and the browser. Only these offsets, never a model's
    // transcription of evidence, may identify a sentence in the confirmed copy.
    record Span(int number, int start, int end) {}
    record Part(Span span, String text) {
        @Override public String toString() { return span.toString(); }
    }

    final List<Part> resume;
    final List<Part> posting;
    final boolean summary;
    final List<String> tags;

    ReviewInput(String resume, String posting, String source) {
        if (!Set.of("summary", "description").contains(source)) throw invalid();
        summary = source.equals("summary");
        this.resume = split(resume, 16000, 320);
        this.posting = split(posting, 12000, 240);
        if (!WORD.matcher(MASK.matcher(resume).replaceAll("")).find() || lacksJobContent(posting, summary))
            throw new InsufficientContent();
        var labels = this.posting.stream().flatMap(p -> tagsIn(p).stream()).distinct().toList();
        tags = summary && !labels.isEmpty() && labels.stream().allMatch(s -> ReviewLibrary.lookup(s) != null)
                ? labels : List.of();
    }

    // A job with only a board title, type and degree does not give the model a task
    // to check. Reject it before the quota reservation, even if copied into the JD field.
    private static boolean lacksJobContent(String posting, boolean summary) {
        var lines = java.util.Arrays.stream(MASK.matcher(posting).replaceAll("").split("[\\n。；;！!？?]"))
                .map(String::strip).filter(WORD.asPredicate()).toList();
        if (lines.isEmpty()) return true;
        boolean board = summary || (lines.size() >= 2 && lines.stream().anyMatch(line -> line.matches("职位\\h.*")));
        return board && lines.stream().allMatch(HEADER.asMatchPredicate());
    }

    private static final Pattern TAGS = Pattern.compile("^(?:(?:任职要求|岗位职责|职位名称)提到|技能标签)\\h+(.+)$");
    static List<String> tagsIn(Part line) {
        var match = TAGS.matcher(line.text());
        if (!match.matches()) return List.of();
        return java.util.Arrays.stream(match.group(1).split("、")).map(String::strip)
                .filter(s -> !s.isEmpty() && s.length() <= 48).toList();
    }

    static ReviewInput parse(byte[] body) {
        if (body.length > MAX_BYTES) throw invalid();
        try {
            JsonNode data = JSON.readTree(body);
            if (!data.isObject() || data.size() != 4 || !data.path("confirmed").isBoolean()
                    || !data.path("confirmed").booleanValue()) throw invalid();
            return new ReviewInput(text(data, "resume"), text(data, "posting"), text(data, "source"));
        } catch (IOException e) {
            throw invalid();
        }
    }

    private static String text(JsonNode data, String name) {
        if (!data.path(name).isTextual()) throw invalid();
        return data.get(name).textValue();
    }

    static boolean sensitive(String text) {
        var value = Normalizer.normalize(text, Normalizer.Form.NFKC);
        if (PRIVATE.matcher(value).find()) return true;
        var match = NUMBER.matcher(value);
        while (match.find()) if (!DATES.matcher(match.group()).matches()) return true;
        return false;
    }

    private static List<Part> split(String text, int max, int lines) {
        if (text.length() > max || text.isBlank()) throw invalid();
        if (sensitive(text)) throw new PrivateInfo();
        var parts = new ArrayList<Part>();
        var matcher = SECTION.matcher(text);
        while (matcher.find()) {
            int start = matcher.start(), end = matcher.end();
            while (start < end && Character.isWhitespace(text.charAt(start))) start++;
            while (start < end && Character.isWhitespace(text.charAt(end - 1))) end--;
            if (start == end) continue;
            if (parts.size() >= lines) throw invalid();
            parts.add(new Part(new Span(parts.size() + 1, start, end), text.substring(start, end)));
        }
        if (parts.isEmpty()) throw invalid();
        return List.copyOf(parts);
    }

    static final class PrivateInfo extends IllegalArgumentException {}
    static final class InsufficientContent extends IllegalArgumentException {}
    private static IllegalArgumentException invalid() {
        return new IllegalArgumentException("请核对两份预览材料并确认发送");
    }
}
