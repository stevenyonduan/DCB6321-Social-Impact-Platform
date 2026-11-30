package edu.gatech.sip6321.auth;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class VerificationControllerTest {
    private final SupabaseAuthClient auth = mock(SupabaseAuthClient.class);
    private final org.springframework.test.web.servlet.MockMvc mvc =
            MockMvcBuilders.standaloneSetup(
                            new AuthenticationController(
                                    mock(SignupService.class),
                                    mock(LoginService.class),
                                    new VerificationService(auth)))
                    .setControllerAdvice(new SignupExceptionHandler())
                    .addFilters(new SignupRequestFilter())
                    .build();

    @Test
    void verifiesAndResendsWithoutReturningIdentityOrSession() throws Exception {
        mvc.perform(
                        post("/api/auth/verify-email")
                                .contentType("application/json")
                                .content("{\"email\":\"a@example.test\",\"code\":\"123456\"}"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(content().json("{\"status\":\"EMAIL_VERIFIED\"}"));
        verify(auth).verifyEmail(new EmailVerificationRequest("a@example.test", "123456"));
        mvc.perform(
                        post("/api/auth/resend-verification")
                                .contentType("application/json")
                                .content("{\"email\":\"a@example.test\"}"))
                .andExpect(status().isAccepted())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(content().json("{\"status\":\"VERIFICATION_REQUEST_ACCEPTED\"}"));
        verify(auth).resendVerification(new ResendVerificationRequest("a@example.test"));
        verifyNoMoreInteractions(auth);
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "{}",
                "{\"email\":\"bad\",\"code\":\"123456\"}",
                "{\"email\":\"a@example.test\",\"code\":123456}",
                "{\"email\":\"a@example.test\",\"code\":\"12345\"}",
                "{\"email\":\"a@example.test\",\"code\":\"12345678901\"}",
                "{\"email\":\"a@example.test\",\"code\":\"123456\",\"type\":\"recovery\"}"
            })
    void rejectsMalformedOrPrivilegedVerification(String body) throws Exception {
        mvc.perform(post("/api/auth/verify-email").contentType("application/json").content(body))
                .andExpect(status().isBadRequest());
        verifyNoInteractions(auth);
    }

    @ParameterizedTest
    @ValueSource(strings = {"verify-email", "resend-verification"})
    void filterCoversBothEndpoints(String path) throws Exception {
        mvc.perform(
                        post("/api/auth/" + path)
                                .contentType("application/json")
                                .content("x".repeat(16385)))
                .andExpect(status().isPayloadTooLarge())
                .andExpect(header().string("Cache-Control", "no-store"));
        mvc.perform(post("/api/auth/" + path).contentType("text/plain").content("private"))
                .andExpect(status().isUnsupportedMediaType());
        mvc.perform(get("/api/auth/" + path)).andExpect(status().isMethodNotAllowed());
        verifyNoInteractions(auth);
    }

    @Test
    void sensitiveDtosAreRedacted() {
        assertThat(new EmailVerificationRequest("private@example.test", "123456").toString())
                .doesNotContain("123456", "private");
        assertThat(new ResendVerificationRequest("private@example.test").toString())
                .doesNotContain("private");
    }
}
