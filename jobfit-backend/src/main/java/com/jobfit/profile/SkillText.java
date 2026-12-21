package com.jobfit.profile;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;

/** Keep punctuation that changes the meaning of a technology name. */
public final class SkillText {
    private SkillText() {}

    public record Token(String text, String key, boolean chinese) {}

    private static final Pattern WORDS = Pattern.compile(
            "spring[\\s-]*(?:boot|cloud|mvc|security)(?![a-z0-9])"
            + "|mybatis[\\s-]*plus(?![a-z0-9])|junit\\s*5(?![a-z0-9])"
            + "|vue\\s*3(?![a-z0-9])|(?:node|vue|react)\\s+js(?![a-z0-9])"
            + "|\\.[nN][eE][tT]|[a-z0-9]+(?:\\.[a-z0-9]+)*(?:\\+\\+|#)?"
            + "|\\p{IsHan}+", Pattern.CASE_INSENSITIVE);

    public static List<Token> tokens(String value) {
        var matches = WORDS.matcher(Normalizer.normalize(value, Normalizer.Form.NFKC));
        var result = new ArrayList<Token>();
        while (matches.find()) {
            String text = matches.group();
            String key = Qualifications.key(text);
            result.add(new Token(text, key, Character.UnicodeScript.of(text.codePointAt(0))
                    == Character.UnicodeScript.HAN));
        }
        return result;
    }
}
