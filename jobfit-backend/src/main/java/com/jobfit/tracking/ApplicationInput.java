package com.jobfit.tracking;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.net.URI;
import java.time.LocalDate;
import java.time.ZoneId;

import static com.jobfit.profile.Qualifications.invalid;

final class ApplicationInput {
    private ApplicationInput() {}

    enum Stage { PLANNED, APPLIED, TEST, INTERVIEW, OFFER, CLOSED }

    record Create(@Positive Long postingId, @Valid Listing listing,
                  @NotNull @Valid Progress progress) {}

    record Edit(@NotNull @Positive Integer revision, @NotNull @Valid Progress progress) {}

    record Listing(@NotBlank @Size(max = 240) String title,
                   @NotBlank @Size(max = 120) String company,
                   @NotNull @Size(max = 240) String city,
                   @NotNull @Pattern(regexp = "实习|校招") String jobType,
                   @NotBlank @Size(max = 1024) String sourceUrl,
                   LocalDate deadline) {
        void assign(ApplicationRow row) {
            URI link;
            try {
                link = URI.create(sourceUrl);
            } catch (IllegalArgumentException ex) {
                throw invalid("请检查岗位原文链接");
            }
            if (!"https".equalsIgnoreCase(link.getScheme()) || link.getHost() == null
                    || link.getRawUserInfo() != null || link.getPort() > 65535) {
                throw invalid("原文须为不含账号的 HTTPS 链接");
            }
            dateRange(deadline);
            row.sourceType = "INDEX";
            row.title = title.strip();
            row.company = company.strip();
            row.city = city.strip();
            row.jobType = jobType;
            row.sourceUrl = sourceUrl;
            row.deadline = deadline;
        }
    }

    record Progress(@NotNull Stage stage, LocalDate appliedOn, LocalDate followUp,
                    @NotNull @Size(max = 60) String resumeTitle,
                    @NotNull @Size(max = 1000) String note) {
        void assign(ApplicationRow row) {
            dateRange(appliedOn);
            dateRange(followUp);
            if (appliedOn != null) {
                if (stage == Stage.PLANNED) throw invalid("待投递记录不能填写已投递日期");
                if (appliedOn.isAfter(LocalDate.now(ZoneId.of("Asia/Shanghai")))) {
                    throw invalid("投递日期不能晚于今天");
                }
                if (followUp != null && followUp.isBefore(appliedOn)) {
                    throw invalid("跟进日期不能早于投递日期");
                }
            }
            if (stage == Stage.CLOSED && followUp != null) throw invalid("已结束的记录无需跟进日期");
            row.stage = stage.name();
            row.appliedOn = appliedOn;
            row.followUp = followUp;
            row.resumeTitle = resumeTitle.strip();
            row.note = note.strip();
        }
    }

    private static void dateRange(LocalDate date) {
        if (date != null && (date.getYear() < 1000 || date.getYear() > 9999)) {
            throw invalid("请使用四位年份");
        }
    }
}
