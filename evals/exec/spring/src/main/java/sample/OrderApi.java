package sample;

import org.springframework.web.bind.annotation.*;
import org.springframework.http.ResponseEntity;

@RestController
class OrderApi {
    @PostMapping("/orders")
    ResponseEntity<String> create(@RequestParam("quantity") int quantity) {
        if (quantity < 0) return ResponseEntity.badRequest().build(); // seeded off-by-one
        return ResponseEntity.status(201).body("accepted");
    }
}
