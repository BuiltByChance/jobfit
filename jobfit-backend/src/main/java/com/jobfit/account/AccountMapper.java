package com.jobfit.account;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

@Mapper
interface AccountMapper extends BaseMapper<Account> {
    @Select("SELECT id, username, password_hash, password_version, display_name, account_role "
            + "FROM account WHERE username = #{username}")
    Account byName(String username);

    @Select("SELECT COUNT(*) FROM account WHERE id = #{id} AND password_version = #{version}")
    int isCurrent(@Param("id") long id, @Param("version") long version);

    @Update("UPDATE account SET display_name = #{name} WHERE id = #{id}")
    int rename(@Param("id") long id, @Param("name") String name);

    @Update("UPDATE account SET password_hash = #{hash}, password_version = password_version + 1 "
            + "WHERE id = #{id} AND password_version = #{version}")
    int replacePassword(@Param("id") long id, @Param("version") long version, @Param("hash") String hash);
}
