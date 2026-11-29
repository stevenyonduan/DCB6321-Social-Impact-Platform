package edu.gatech.sip6321.account;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import edu.gatech.sip6321.auth.*;
import edu.gatech.sip6321.social.SocialFailure;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.*;
import org.springframework.mock.env.MockEnvironment;

class ProfileAvatarServiceTest {
    final UUID requester = UUID.randomUUID(), target = UUID.randomUUID();
    final List<String> headers = List.of("Bearer test-access");
    final SupabaseAuthClient auth = mock(SupabaseAuthClient.class);
    final UserService users = mock(UserService.class);
    final ProfileAvatarStorage storage = spy(new ProfileAvatarStorage(new MockEnvironment()));
    final ProfileAvatarService service =
            new ProfileAvatarService(new ProfileService(auth, users), users, storage);
    final User member = mock(User.class);
    final String reference = "profile-avatars/avatars/" + target + "/" + UUID.randomUUID() + ".png";

    @BeforeEach
    void setup() {
        var account = mock(User.class);
        when(account.getId()).thenReturn(requester);
        when(auth.verifyAccessToken("test-access")).thenReturn(requester);
        when(users.getById(requester)).thenReturn(account);
        when(member.getId()).thenReturn(target);
        when(member.getAvatarUrl()).thenReturn(reference);
        when(users.getById(target)).thenReturn(member);
    }

    @AfterEach
    void close() {
        storage.close();
    }

    @Test
    void downloadsOnlyThePersistedTargetsManagedPhoto() {
        var photo = new ProfileAvatarService.Photo(new byte[] {1, 2}, "image/png");
        doReturn(photo).when(storage).download(target, reference);
        assertThat(service.member(headers, target.toString())).isSameAs(photo);
        var ordered = inOrder(auth, users, storage);
        ordered.verify(auth).verifyAccessToken("test-access");
        ordered.verify(users).getById(requester);
        ordered.verify(users).getById(target);
        ordered.verify(storage).owns(target, reference);
        ordered.verify(storage).download(target, reference);
        verifyNoMoreInteractions(auth, users, storage);
    }

    @Test
    void ownAndMemberReadsUseTheSameReferenceValidation() {
        String ownReference =
                "profile-avatars/avatars/" + requester + "/" + UUID.randomUUID() + ".png";
        when(member.getId()).thenReturn(requester);
        when(member.getAvatarUrl()).thenReturn(ownReference);
        when(users.getById(requester)).thenReturn(member);
        var photo = new ProfileAvatarService.Photo(new byte[] {1}, "image/png");
        doReturn(photo).when(storage).download(requester, ownReference);
        assertThat(service.get(headers)).isSameAs(photo);
        assertThat(service.member(headers, requester.toString())).isSameAs(photo);
        verify(storage, times(2)).owns(requester, ownReference);
        verify(storage, times(2)).download(requester, ownReference);
    }

    @Test
    void rejectsAbsentLegacyAndManipulatedPersistedReferencesWithoutDownloading() {
        String filename = UUID.randomUUID() + ".png";
        for (String value :
                new String[] {
                    null,
                    "",
                    "https://example.test/avatar.png",
                    "profile-avatars/avatars/" + requester + "/" + filename,
                    "another-bucket/avatars/" + target + "/" + filename,
                    "profile-avatars/avatars/" + target + "/../" + filename,
                    reference + "?token=private",
                    reference + "#fragment",
                    reference.replace(".png", ".svg"),
                    "profile-avatars/avatars/" + target + "/%2e%2e/" + filename
                }) {
            when(member.getAvatarUrl()).thenReturn(value);
            assertThatThrownBy(() -> service.member(headers, target.toString()))
                    .isInstanceOf(ProfileFailure.class)
                    .extracting("code")
                    .isEqualTo("AVATAR_NOT_FOUND");
        }
        verify(storage, never()).download(any(), any());
    }

    @Test
    void rejectsMissingRequesterBeforeTargetAndStorageAccess() {
        when(users.getById(requester)).thenThrow(new AccountNotFoundException());
        assertThatThrownBy(() -> service.member(headers, target.toString()))
                .isInstanceOf(ProfileFailure.class)
                .extracting("code")
                .isEqualTo("ACCOUNT_PROVISIONING_REQUIRED");
        verify(users, never()).getById(target);
        verifyNoInteractions(storage);
    }

    @Test
    void rejectsMissingTargetBeforeStorageAccess() {
        when(users.getById(target)).thenThrow(new AccountNotFoundException());
        assertThatThrownBy(() -> service.member(headers, target.toString()))
                .isInstanceOf(ProfileFailure.class)
                .extracting("code")
                .isEqualTo("MEMBER_NOT_FOUND");
        verifyNoInteractions(storage);
    }

    @Test
    void preservesStorageFailure() {
        doThrow(SocialFailure.storage()).when(storage).download(target, reference);
        assertThatThrownBy(() -> service.member(headers, target.toString()))
                .isInstanceOf(SocialFailure.class)
                .extracting("code")
                .isEqualTo("STORAGE_UNAVAILABLE");
    }
}
