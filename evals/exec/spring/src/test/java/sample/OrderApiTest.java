package sample;

import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import static org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class OrderApiTest {
    private final MockMvc api = standaloneSetup(new OrderApi()).build();

    @Test void rejectsZero() throws Exception {
        api.perform(post("/orders").param("quantity", "0")).andExpect(status().isBadRequest());
    }

    @Test void acceptsPositive() throws Exception {
        api.perform(post("/orders").param("quantity", "1")).andExpect(status().isCreated());
    }
}
