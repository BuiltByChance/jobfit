package com.jobfit.jobs;

import java.util.List;
import org.apache.ibatis.annotations.*;

@Mapper
interface FavoriteMapper {
    @Select("""
        SELECT job_id FROM favorite WHERE account_id = #{owner}
        UNION ALL SELECT job_id FROM board_favorite WHERE account_id = #{owner}
        """)
    List<Long> ids(long owner);

    record SavedJob(long jobId, String snapshot) {}

    @Select("SELECT job_id, snapshot FROM board_favorite WHERE account_id = #{owner}")
    List<SavedJob> board(long owner);

    @Select("SELECT snapshot FROM board_favorite WHERE account_id = #{owner} AND job_id = #{job}")
    String archived(@Param("owner") long owner, @Param("job") long job);

    @Insert("INSERT INTO board_favorite(account_id, job_id, snapshot) VALUES (#{owner}, #{job}, #{snapshot})")
    void saveBoard(@Param("owner") long owner, @Param("job") long job, @Param("snapshot") String snapshot);

    @Delete("DELETE FROM board_favorite WHERE account_id = #{owner} AND job_id = #{job}")
    void removeBoard(@Param("owner") long owner, @Param("job") long job);

    @Insert("INSERT INTO favorite(account_id, job_id) VALUES (#{owner}, #{job})")
    void save(@Param("owner") long owner, @Param("job") long job);

    @Delete("DELETE FROM favorite WHERE account_id = #{owner} AND job_id = #{job}")
    void remove(@Param("owner") long owner, @Param("job") long job);
}
