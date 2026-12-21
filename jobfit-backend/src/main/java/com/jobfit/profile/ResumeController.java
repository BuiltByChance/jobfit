package com.jobfit.profile;

import jakarta.validation.Valid;
import java.security.Principal;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/resumes")
class ResumeController {
    private final ResumeService resumes;

    ResumeController(ResumeService resumes) {
        this.resumes = resumes;
    }

    @GetMapping
    List<Resume> list(Principal principal) {
        return resumes.list(principal);
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    Resume add(@Valid @RequestBody ResumeInput input, Principal principal) {
        return resumes.add(input, principal);
    }

    @PutMapping("/{id}")
    Resume update(@PathVariable long id, @Valid @RequestBody ResumeInput input, Principal principal) {
        return resumes.update(id, input, principal);
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void delete(@PathVariable long id, Principal principal) {
        resumes.delete(id, principal);
    }
}
