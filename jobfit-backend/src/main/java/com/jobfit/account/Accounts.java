package com.jobfit.account;

import java.security.Principal;
import java.util.Locale;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.userdetails.User;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class Accounts implements UserDetailsService {
    public record Profile(long id, String username, String displayName, boolean admin) {}

    private final AccountMapper accounts;
    private final PasswordEncoder passwords;

    Accounts(AccountMapper accounts, PasswordEncoder passwords) {
        this.accounts = accounts;
        this.passwords = passwords;
    }

    @Override
    public UserDetails loadUserByUsername(String username) {
        var account = accounts.byName(normalize(username));
        if (account == null) throw new UsernameNotFoundException("账号或密码不正确");
        return User.withUsername(account.username).password(account.passwordHash)
                .roles(account.accountRole).build();
    }

    private Account requireAccount(Principal principal) {
        Account account = principal == null ? null : accounts.byName(principal.getName());
        if (account == null) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "请重新登录");
        return account;
    }

    public Profile current(Principal principal) {
        return profile(requireAccount(principal));
    }

    static boolean validPassword(String value) {
        return !value.isBlank() && value.codePointCount(0, value.length()) >= 8
                && value.getBytes(java.nio.charset.StandardCharsets.UTF_8).length <= 72;
    }

    void register(String username, String displayName, String password, boolean admin) {
        Account account = new Account();
        account.username = normalize(username);
        account.displayName = displayName.strip();
        account.passwordHash = passwords.encode(password);
        account.accountRole = admin ? "ADMIN" : "USER";
        try {
            accounts.insert(account);
        } catch (DuplicateKeyException duplicate) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "这个账号已被使用，换一个试试");
        }
    }

    void initializeAdmin(String name, String password) {
        if (name.isBlank() && password.isBlank()) return;
        if (!name.matches("[a-zA-Z0-9_]{3,32}") || !validPassword(password)) {
            throw new IllegalStateException("请检查管理员账号和密码格式");
        }
        var existing = accounts.byName(normalize(name));
        if (existing == null) register(name, "岗位管理员", password, true);
        else if (!"ADMIN".equals(existing.accountRole)) {
            throw new IllegalStateException("管理员账号已被普通用户占用，请更换管理员账号");
        }
    }

    Profile rename(Principal principal, String displayName) {
        Account account = requireAccount(principal);
        account.displayName = displayName.strip();
        accounts.updateById(account);
        return profile(account);
    }

    private static String normalize(String username) {
        return username.strip().toLowerCase(Locale.ROOT);
    }

    private static Profile profile(Account account) {
        return new Profile(account.id, account.username, account.displayName, "ADMIN".equals(account.accountRole));
    }
}
