package com.jobfit.jobs;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import java.util.List;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Select;

@Mapper
interface JobMapper extends BaseMapper<JobRow> {
    record FilterRow(String city, String category, String origin) {}

    @Select("""
        SELECT DISTINCT city, category,
            CASE WHEN is_sample THEN 'sample' WHEN source_url IS NOT NULL THEN 'public' ELSE 'custom' END AS origin
        FROM job_posting
        """)
    List<FilterRow> filterOptions();
}
