package com.jobfit.tracking;

import jakarta.validation.Valid;
import java.security.Principal;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/applications")
class ApplicationController {
    private final ApplicationService service;

    ApplicationController(ApplicationService service) {
        this.service = service;
    }

    @GetMapping
    List<ApplicationRow.View> list(Principal principal) {
        return service.list(principal);
    }

    @GetMapping("/statuses")
    List<ApplicationService.Status> statuses(Principal principal) {
        return service.statuses(principal);
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    ApplicationRow.View add(@Valid @RequestBody ApplicationInput.Create form, Principal principal) {
        return service.add(principal, form);
    }

    @PutMapping("/{id}")
    ApplicationRow.View update(@PathVariable long id, @Valid @RequestBody ApplicationInput.Edit form,
                               Principal principal) {
        return service.update(principal, id, form);
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void delete(@PathVariable long id, @RequestParam int revision, Principal principal) {
        service.remove(principal, id, revision);
    }
}
