package com.jobfit.profile;

import java.util.List;

public record Resume(long id, String title, String targetRole, String city, int expectedSalary,
                     String education, int experienceMonths, List<String> skills, String projectText) {
    // ID 0 is virtual and immutable. It never belongs to a real account.
    public static Resume sample() {
        return new Resume(0, "后端开发简历", "Java 后端开发", "广州", 10000, "本科", 6,
                List.of("Java", "Spring Boot", "MySQL", "Redis", "Git", "Linux", "Python", "Vue 3"),
                "在校园预约平台负责 Java 接口与 MySQL 订单存储，使用 Redis 缓存热门时段。"
                + "用 Python 整理测试数据，在 Linux 环境部署 Spring Boot 应用，并用 Git 参与团队协作。");
    }
}
