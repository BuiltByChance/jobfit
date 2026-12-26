package com.jobfit.jobs;

import jakarta.validation.Valid;
import java.security.Principal;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api")
class JobController {
    private final JobService service;
    private final DiscoveryRanker ranker;

    JobController(JobService service, DiscoveryRanker ranker) {
        this.service = service;
        this.ranker = ranker;
    }

    @GetMapping("/jobs/options")
    JobService.Options options() {
        return service.options();
    }

    @GetMapping("/jobs")
    JobService.Page search(@Valid @ModelAttribute JobSearch filter,
                           @RequestParam(defaultValue = "keyword") String retrieval, Principal principal) {
        if (!"keyword".equals(retrieval) && !"bm25f".equals(retrieval)) {
            throw com.jobfit.profile.Qualifications.invalid("请选择有效的检索方式");
        }
        if ("bm25f".equals(retrieval) || "bm25f".equals(filter.sort())) {
            return ranker.search(filter, service.discovery(filter, principal));
        }
        return service.search(filter, principal);
    }

    @GetMapping("/jobs/{id}")
    Job get(@PathVariable long id) {
        return service.get(id);
    }

    @GetMapping("/jobs/{id}/match")
    JobService.Result match(@PathVariable long id, @RequestParam(defaultValue = "0") long resumeId,
                            Principal principal) {
        return service.single(id, resumeId, principal);
    }

    // Keep private resume comparisons outside the public /jobs/** routes.
    @GetMapping("/matches/{jobId}/compare")
    JobService.Comparison compare(@PathVariable long jobId, @RequestParam long base,
                                  @RequestParam long other, Principal principal) {
        return service.compare(jobId, base, other, principal);
    }

    @PutMapping("/favorites/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void save(@PathVariable long id, Principal principal) {
        service.save(id, principal);
    }

    @DeleteMapping("/favorites/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void remove(@PathVariable long id, Principal principal) {
        service.remove(id, principal);
    }

    @PostMapping("/admin/jobs")
    @ResponseStatus(HttpStatus.CREATED)
    Job post(@Valid @RequestBody JobInput form) {
        return service.create(form);
    }

    @PutMapping("/admin/jobs/{id}")
    Job put(@PathVariable long id, @Valid @RequestBody JobInput form) {
        return service.edit(id, form);
    }

    @DeleteMapping("/admin/jobs/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void delete(@PathVariable long id) {
        service.delete(id);
    }
}
