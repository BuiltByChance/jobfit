package com.jobfit;

import com.jobfit.profile.Qualifications;
import com.jobfit.profile.SkillDictionary;
import com.jobfit.profile.SkillText;
import java.util.List;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class SkillDictionaryTest {
    @Test void vocabularyMirrorsSavedTagAndMatcherKeys() {
        for (var term : SkillDictionary.TERMS) {
            for (String alias : term.aliases()) {
                assertEquals(Qualifications.key(term.label()), Qualifications.key(alias));
                assertEquals(List.of(term.label()), Qualifications.normalizeSkills(List.of(term.label(), alias)));
            }
        }
        assertEquals(List.of("JS", "Java", "Spring Boot", "Go", "C++", "C#", "C"),
                Qualifications.normalizeSkills(List.of("JS", "JavaScript", "Java", "ＪＡＶＡ",
                        "Spring Boot", "Spring-Boot", "Go", "Golang", "C++", "C#", "C")));
    }

    @Test void punctuationAndVersionWordsPreserveTheRightTechnology() {
        assertEquals(List.of("mybatis-plus", "junit", "springboot", "java", "javascript"),
                SkillText.tokens("MyBatis Plus, JUnit5 Spring-Boot Java JS").stream()
                        .map(SkillText.Token::key).toList());
        assertNotEquals(Qualifications.key("SQL"), Qualifications.key("MySQL"));
        assertNotEquals(Qualifications.key("Java"), Qualifications.key("JavaScript"));
        assertNotEquals(Qualifications.key("Spring"), Qualifications.key("Spring Boot"));
    }
}
