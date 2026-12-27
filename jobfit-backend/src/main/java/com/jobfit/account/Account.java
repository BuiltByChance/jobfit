package com.jobfit.account;

import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;

@TableName("account")
class Account {
    @TableId public Long id;
    public String username;
    public String passwordHash;
    public long passwordVersion;
    public String displayName;
    public String accountRole;
}
