package com.jobfit.jobs;

import java.util.List;
import org.apache.ibatis.annotations.*;

@Mapper
interface FavoriteMapper {
    @Select("SELECT job_id FROM favorite WHERE account_id = #{owner}")
    List<Long> ids(long owner);

    @Insert("INSERT INTO favorite(account_id, job_id) VALUES (#{owner}, #{job})")
    void save(@Param("owner") long owner, @Param("job") long job);

    @Delete("DELETE FROM favorite WHERE account_id = #{owner} AND job_id = #{job}")
    void remove(@Param("owner") long owner, @Param("job") long job);
}
