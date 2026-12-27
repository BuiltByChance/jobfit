package com.jobfit.account;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.csrf.CsrfFilter;

@Configuration
class SecurityConfig {
    @Bean
    PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder(11);
    }

    @Bean
    ApplicationRunner adminSetup(Accounts accounts,
            @Value("${JOBFIT_ADMIN_NAME:}") String name,
            @Value("${JOBFIT_ADMIN_PASSWORD:}") String password) {
        return args -> accounts.initializeAdmin(name, password);
    }

    @Bean
    SecurityFilterChain security(HttpSecurity http, ObjectMapper json, Accounts accounts,
            @Value("${server.servlet.session.cookie.name:JOBFIT_SESSION}") String sessionCookie) throws Exception {
        // CSRF is enabled. The Vue client refreshes its token after login and logout.
        return http
            .addFilterBefore(new LoginVersionFilter(accounts), CsrfFilter.class)
            .authorizeHttpRequests(auth -> auth
                .requestMatchers(HttpMethod.GET, "/api/session", "/api/jobs", "/api/jobs/**").permitAll()
                .requestMatchers(HttpMethod.POST, "/api/auth/register").permitAll()
                .requestMatchers("/api/admin/**").hasRole("ADMIN")
                .requestMatchers("/api/**").authenticated()
                .anyRequest().permitAll())
            .requestCache(cache -> cache.disable())
            .formLogin(form -> form
                .loginProcessingUrl("/api/auth/login")
                .successHandler((req, res, auth) -> res.setStatus(204))
                .failureHandler((req, res, ex) -> error(json, res, 401, "账号或密码不正确")))
            .logout(logout -> logout
                .logoutUrl("/api/auth/logout")
                // Cookies on the same host span ports. Clear only this instance's session.
                .deleteCookies(sessionCookie)
                .logoutSuccessHandler((req, res, auth) -> res.setStatus(204)))
            .exceptionHandling(exceptions -> exceptions
                .authenticationEntryPoint((req, res, ex) -> error(json, res, 401, "请先登录"))
                .accessDeniedHandler((req, res, ex) -> error(json, res, 403, "无权执行此操作或会话已过期，请刷新后重试")))
            .build();
    }

    private static void error(ObjectMapper json, HttpServletResponse response, int code, String message)
            throws IOException {
        response.setStatus(code);
        response.setContentType("application/json;charset=UTF-8");
        json.writeValue(response.getWriter(), Map.of("message", message));
    }
}
