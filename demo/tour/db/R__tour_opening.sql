-- Optional fixture for Start-JobFitTour.cmd only. Keep the 24 canonical samples unchanged.
INSERT INTO job_posting (
    title, company, industry, category, city, job_type,
    salary_unit, salary_min, salary_max, education, experience_months,
    deadline, skills, description, is_sample
) VALUES (
    '后端开发实习生', '示例工作室', '软件服务', '后端开发', '广州', '实习',
    'DAY', 150, 200, '本科', NULL,
    '2027-01-15', 'Java,Spring Boot,MySQL,Docker',
    '参与课程预约服务开发，维护接口测试和容器部署脚本。
实习至少 3 个月，每周到岗 4 天。
有 Spring Boot 项目经验者优先。', FALSE
);
