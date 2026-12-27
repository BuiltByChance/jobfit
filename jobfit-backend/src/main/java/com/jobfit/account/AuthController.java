package com.jobfit.account;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.security.Principal;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.security.web.authentication.logout.SecurityContextLogoutHandler;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api")
class AuthController {
    record Registration(
            @NotBlank(message = "请输入账号")
            @Pattern(regexp = "[a-zA-Z0-9_]{3,32}", message = "账号需为 3–32 位字母、数字或下划线") String username,
            @NotBlank(message = "请输入昵称") @Size(max = 40, message = "昵称不能超过 40 字") String displayName,
            @NotBlank(message = "请输入密码") String password) {
        @Override public String toString() { return "Registration[redacted]"; }
    }

    record PasswordChange(@NotBlank(message = "请输入当前密码") String currentPassword,
                          @NotBlank(message = "请输入新密码") String newPassword) {
        @Override public String toString() { return "PasswordChange[redacted]"; }
    }

    record Nickname(@NotBlank(message = "请输入昵称") @Size(max = 40, message = "昵称不能超过 40 字") String displayName) {}
    record SessionInfo(Accounts.Profile user, String csrfToken, boolean guidedDemo, boolean persistent) {}

    private final Accounts accounts;
    private final boolean guidedDemo;
    private final boolean persistent;

    AuthController(Accounts accounts, @Value("${jobfit.guided-demo:false}") boolean guidedDemo,
                   @Value("${spring.datasource.url:}") String jdbcUrl) {
        this.accounts = accounts;
        // Only the disposable tour may promise that the data disappears on shutdown.
        this.guidedDemo = guidedDemo && jdbcUrl.startsWith("jdbc:h2:mem:");
        this.persistent = jdbcUrl.startsWith("jdbc:mysql:") || jdbcUrl.startsWith("jdbc:h2:file:");
    }

    @GetMapping("/session")
    SessionInfo session(Principal principal, CsrfToken csrf) {
        return new SessionInfo(principal == null ? null : accounts.current(principal), csrf.getToken(),
                guidedDemo, persistent);
    }

    @PostMapping("/auth/register")
    @ResponseStatus(HttpStatus.CREATED)
    void register(@Valid @RequestBody Registration form) {
        if (!Accounts.validPassword(form.password())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "密码至少 8 个字符，UTF-8 长度不超过 72 字节");
        }
        accounts.register(form.username(), form.displayName(), form.password(), false);
    }

    @PutMapping("/account")
    Accounts.Profile rename(Principal principal, @Valid @RequestBody Nickname name) {
        return accounts.rename(principal, name.displayName());
    }

    @PutMapping("/account/password")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void changePassword(Authentication authentication, @Valid @RequestBody PasswordChange change,
                        HttpServletRequest request, HttpServletResponse response) {
        accounts.changePassword(authentication, change.currentPassword(), change.newPassword());
        new SecurityContextLogoutHandler().logout(request, response, authentication);
    }
}
