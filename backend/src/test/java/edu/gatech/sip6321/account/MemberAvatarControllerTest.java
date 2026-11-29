package edu.gatech.sip6321.account;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import edu.gatech.sip6321.auth.*;
import edu.gatech.sip6321.social.SocialFailure;
import java.util.UUID;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.CannotCreateTransactionException;
import org.springframework.transaction.TransactionSystemException;

@WebMvcTest(controllers = ProfileAvatarController.class, properties = "SIP_AUTH_ENABLED=true")
@Import({ProfileAvatarService.class, ProfileService.class, ProfileExceptionHandler.class})
class MemberAvatarControllerTest {
    final UUID requester = UUID.randomUUID(), target = UUID.randomUUID();
    final String token = "Bearer test-access";
    final String reference = "profile-avatars/avatars/" + target + "/" + UUID.randomUUID() + ".png";
    @Autowired MockMvc mvc;
    @MockitoBean SupabaseAuthClient auth;
    @MockitoBean UserService users;
    @MockitoBean ProfileAvatarStorage storage;
    User member;

    String path(UUID id) {
        return "/api/users/" + id + "/avatar";
    }

    @BeforeEach
    void setup() {
        var account = mock(User.class);
        when(account.getId()).thenReturn(requester);
        when(auth.verifyAccessToken("test-access")).thenReturn(requester);
        when(users.getById(requester)).thenReturn(account);
        member = mock(User.class);
        when(member.getId()).thenReturn(target);
        when(member.getAvatarUrl()).thenReturn(reference);
        when(users.getById(target)).thenReturn(member);
        when(storage.owns(target, reference)).thenReturn(true);
    }

    @ParameterizedTest
    @ValueSource(strings = {"image/png", "image/jpeg"})
    void provisionedMembersReadOtherAndOwnPhotos(String mediaType) throws Exception {
        byte[] bytes = {1, 2, 3};
        for (UUID id : new UUID[] {target, requester}) {
            String imageReference =
                    "profile-avatars/avatars/"
                            + id
                            + "/"
                            + UUID.randomUUID()
                            + (mediaType.equals("image/png") ? ".png" : ".jpg");
            var owner = mock(User.class);
            when(owner.getId()).thenReturn(id);
            when(owner.getAvatarUrl()).thenReturn(imageReference);
            when(users.getById(id)).thenReturn(owner);
            when(storage.owns(id, imageReference)).thenReturn(true);
            when(storage.download(id, imageReference))
                    .thenReturn(new ProfileAvatarService.Photo(bytes, mediaType));
            mvc.perform(get(path(id)).header("Authorization", token))
                    .andExpect(status().isOk())
                    .andExpect(content().bytes(bytes))
                    .andExpect(content().contentType(mediaType))
                    .andExpect(header().string("Cache-Control", "no-store"))
                    .andExpect(header().string("X-Content-Type-Options", "nosniff"));
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "Basic invalid", "Bearer one two", "Bearer expired"})
    void rejectsMissingMalformedAndInvalidTokensBeforeDatabase(String header) throws Exception {
        when(auth.verifyAccessToken("expired")).thenThrow(ProfileFailure.unauthorized());
        var request = get(path(target));
        if (!header.isEmpty()) request.header("Authorization", header);
        mvc.perform(request)
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("UNAUTHORIZED"))
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().string("WWW-Authenticate", "Bearer"));
        verifyNoInteractions(users, storage);
    }

    @Test
    void missingRequesterCannotReadTarget() throws Exception {
        when(users.getById(requester)).thenThrow(new AccountNotFoundException());
        mvc.perform(get(path(target)).header("Authorization", token))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("ACCOUNT_PROVISIONING_REQUIRED"))
                .andExpect(header().string("Cache-Control", "no-store"));
        verify(users, never()).getById(target);
        verifyNoInteractions(storage);
    }

    @Test
    void missingMemberAndMissingPhotoAreSafe404s() throws Exception {
        when(users.getById(target)).thenThrow(new AccountNotFoundException());
        mvc.perform(get(path(target)).header("Authorization", token).accept("image/png"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("MEMBER_NOT_FOUND"))
                .andExpect(jsonPath("$.message").value("Member profile is unavailable."))
                .andExpect(header().string("Cache-Control", "no-store"));
        doReturn(member).when(users).getById(target);
        when(member.getAvatarUrl()).thenReturn(null);
        mvc.perform(get(path(target)).header("Authorization", token).accept("image/png"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("AVATAR_NOT_FOUND"))
                .andExpect(header().string("Cache-Control", "no-store"));
        verify(storage, never()).download(any(), any());
    }

    @ParameterizedTest
    @ValueSource(strings = {"not-a-uuid", "1-1-1-1-1"})
    void invalidTargetIdsAreSafe(String id) throws Exception {
        mvc.perform(get("/api/users/" + id + "/avatar").header("Authorization", token))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_REQUEST"))
                .andExpect(header().string("Cache-Control", "no-store"));
        verify(users, never()).getById(target);
        verifyNoInteractions(storage);
    }

    @Test
    void storageAndDatabaseFailuresDoNotLeakDetails() throws Exception {
        when(storage.download(target, reference)).thenThrow(SocialFailure.storage());
        mvc.perform(get(path(target)).header("Authorization", token))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("STORAGE_UNAVAILABLE"))
                .andExpect(header().string("Cache-Control", "no-store"));
        for (var failure :
                new RuntimeException[] {
                    new DataAccessResourceFailureException("private SQL password"),
                    new CannotCreateTransactionException("private SQL password"),
                    new TransactionSystemException("private SQL password")
                }) {
            doThrow(failure).when(users).getById(target);
            var response =
                    mvc.perform(get(path(target)).header("Authorization", token))
                            .andExpect(status().isServiceUnavailable())
                            .andExpect(jsonPath("$.code").value("ACCOUNT_UNAVAILABLE"))
                            .andExpect(header().string("Cache-Control", "no-store"))
                            .andReturn()
                            .getResponse()
                            .getContentAsString();
            assertThat(response).doesNotContain("private", "SQL", "password", reference, token);
        }
    }

    @Test
    void clientParametersCannotSelectAnotherStorageObject() throws Exception {
        when(storage.download(target, reference))
                .thenReturn(new ProfileAvatarService.Photo(new byte[] {1}, "image/png"));
        mvc.perform(
                        get(path(target))
                                .header("Authorization", token)
                                .param("userId", requester.toString())
                                .param("avatarUrl", "https://attacker.example/photo")
                                .param("reference", "another-bucket/private.png")
                                .param("path", "../private.png"))
                .andExpect(status().isOk())
                .andExpect(content().bytes(new byte[] {1}));
        verify(storage).owns(target, reference);
        verify(storage).download(target, reference);
        verifyNoMoreInteractions(storage);
    }

    @Test
    void referencesOutsideTheTargetNamespaceNeverDownload() throws Exception {
        String wrong = "profile-avatars/avatars/" + requester + "/" + UUID.randomUUID() + ".png";
        when(member.getAvatarUrl()).thenReturn(wrong);
        mvc.perform(get(path(target)).header("Authorization", token))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("AVATAR_NOT_FOUND"));
        verify(storage).owns(target, wrong);
        verify(storage, never()).download(any(), any());
    }
}
