package com.growthbuddy.user;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.growthbuddy.common.CurrentUserInterceptor;
import com.growthbuddy.common.GlobalExceptionHandler;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.RequestBuilder;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

/** Nobody but an admin can tell the portal exists: every method and path under it is a 404 (bar the empty list). */
class AdminPortalTest {

    private static final UUID SOMEONE = UUID.randomUUID();

    private final MockMvc mvc;

    AdminPortalTest() {
        SessionService sessions = mock(SessionService.class);
        when(sessions.resolve("signed-in")).thenReturn(Optional.of(SOMEONE));
        UserRepository users = mock(UserRepository.class);
        when(users.findById(SOMEONE)).thenReturn(Optional.empty());
        mvc = MockMvcBuilders.standaloneSetup(new AdminController(users, null, null))
                .addInterceptors(new CurrentUserInterceptor(sessions))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    private static List<MockHttpServletRequestBuilder> everyKindOfRequest() {
        return List.of(
                get("/api/admin/stats"),
                put("/api/admin/feature-locks").contentType(MediaType.APPLICATION_JSON).content("{\"feature\":\"money\"}"),
                delete("/api/admin/feature-locks?feature=money"),
                post("/api/admin/feature-locks"), // no such method: must not answer 405
                patch("/api/admin/feature-locks"),
                get("/api/admin"),
                get("/api/admin/anything-else"));
    }

    @Test
    void aVisitorWithNoTokenGetsANotFound() throws Exception {
        for (RequestBuilder r : everyKindOfRequest()) {
            mvc.perform(r).andExpect(status().isNotFound());
        }
        mvc.perform(get("/api/admin/feature-locks")).andExpect(status().isNotFound());
    }

    @Test
    void aSignedInNonAdminGetsANotFound() throws Exception {
        for (MockHttpServletRequestBuilder r : everyKindOfRequest()) {
            mvc.perform(r.header("Authorization", "Bearer signed-in")).andExpect(status().isNotFound());
        }
        // The one exception: Settings asks this on every open, so it is an empty 204 (AdminController.list).
        mvc.perform(get("/api/admin/feature-locks").header("Authorization", "Bearer signed-in"))
                .andExpect(status().isNoContent());
    }

    /** The catch-all must not shadow the real routes for the one person they are for. */
    @Test
    void anAdminReachesTheListButNotAWrongVerb() throws Exception {
        UUID adminId = UUID.randomUUID();
        User admin = mock(User.class);
        when(admin.getId()).thenReturn(adminId);
        when(admin.isEmailVerified()).thenReturn(true);
        when(admin.getEmail()).thenReturn("KaushikVishnuDurai@gmail.com"); // any case
        SessionService sessions = mock(SessionService.class);
        when(sessions.resolve("admin")).thenReturn(Optional.of(adminId));
        UserRepository users = mock(UserRepository.class);
        when(users.findById(adminId)).thenReturn(Optional.of(admin));
        FeatureLocks locks = mock(FeatureLocks.class);
        when(locks.list()).thenReturn(List.of());
        MockMvc asAdmin = MockMvcBuilders.standaloneSetup(new AdminController(users, locks, null))
                .addInterceptors(new CurrentUserInterceptor(sessions))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();

        asAdmin.perform(get("/api/admin/feature-locks").header("Authorization", "Bearer admin"))
                .andExpect(status().isOk());
        asAdmin.perform(post("/api/admin/feature-locks").header("Authorization", "Bearer admin"))
                .andExpect(status().isNotFound());
    }
}
