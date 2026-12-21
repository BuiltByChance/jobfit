package com.jobfit.account;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Select;

@Mapper
interface AccountMapper extends BaseMapper<Account> {
    @Select("SELECT id, username, password_hash, display_name, account_role FROM account WHERE username = #{username}")
    Account byName(String username);
}
