package com.jobfit.jobs;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import java.util.List;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Select;

@Mapper
interface JobMapper extends BaseMapper<JobRow> {
    @Select("SELECT DISTINCT city FROM job_posting ORDER BY city")
    List<String> cities();

    @Select("SELECT DISTINCT category FROM job_posting ORDER BY category")
    List<String> categories();
}
