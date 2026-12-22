package com.jobfit.api;

import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.validation.BindException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.server.ResponseStatusException;

@RestControllerAdvice
public class ApiErrors {
    @ExceptionHandler(ResponseStatusException.class)
    ResponseEntity<?> message(ResponseStatusException error) {
        String reason = error.getReason();
        return ResponseEntity.status(error.getStatusCode())
                .body(Map.of("message", reason != null ? reason : "请求未完成"));
    }

    @ExceptionHandler(BindException.class)
    ResponseEntity<?> validation(BindException error) {
        var field = error.getBindingResult().getFieldError();
        if (field == null) return badInput();
        if (field.isBindingFailure()) {
            if ("minSalary".equals(field.getField()) || "maxSalary".equals(field.getField())) {
                return ResponseEntity.badRequest().body(Map.of("message", "薪资请输入 0 到 200000 之间的整数"));
            }
            return badInput();
        }
        String message = field.getDefaultMessage();
        return ResponseEntity.badRequest().body(Map.of("message", message != null ? message : "请检查输入内容"));
    }

    @ExceptionHandler({HttpMessageNotReadableException.class, MethodArgumentTypeMismatchException.class})
    ResponseEntity<?> badInput() {
        return ResponseEntity.badRequest().body(Map.of("message", "请检查请求格式或参数类型"));
    }
}
