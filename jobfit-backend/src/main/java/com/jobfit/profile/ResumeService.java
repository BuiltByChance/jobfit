package com.jobfit.profile;

import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper;
import com.jobfit.account.Accounts;
import java.security.Principal;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class ResumeService {
    private final ResumeMapper mapper;
    private final Accounts accounts;

    ResumeService(ResumeMapper mapper, Accounts accounts) {
        this.mapper = mapper;
        this.accounts = accounts;
    }

    public Resume find(long id, Principal principal) {
        if (id == 0) return Resume.sample();
        ResumeRow row = mapper.selectOne(owned(principal).eq("id", id));
        if (row == null) throw missing();
        return row.view();
    }

    List<Resume> list(Principal principal) {
        return mapper.selectList(owned(principal).orderByDesc("id")).stream().map(ResumeRow::view).toList();
    }

    Resume add(ResumeInput input, Principal principal) {
        var row = input.toRow(accounts.current(principal).id());
        mapper.insert(row);
        return row.view();
    }

    Resume update(long id, ResumeInput input, Principal principal) {
        var row = input.toRow(accounts.current(principal).id());
        int changed = mapper.update(row, new UpdateWrapper<ResumeRow>()
                .eq("account_id", row.accountId).eq("id", id));
        if (changed == 0) throw missing();
        row.id = id;
        return row.view();
    }

    void delete(long id, Principal principal) {
        if (mapper.delete(owned(principal).eq("id", id)) == 0) throw missing();
    }

    private QueryWrapper<ResumeRow> owned(Principal principal) {
        return new QueryWrapper<ResumeRow>().eq("account_id", accounts.current(principal).id());
    }

    private ResponseStatusException missing() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, "找不到这份简历");
    }
}
