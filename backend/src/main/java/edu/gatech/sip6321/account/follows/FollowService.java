package edu.gatech.sip6321.account.follows;

import edu.gatech.sip6321.account.UserRepository;
import edu.gatech.sip6321.auth.ProfileFailure;
import edu.gatech.sip6321.auth.ProfileService;
import edu.gatech.sip6321.organization.OrganizationFailure;
import edu.gatech.sip6321.organization.OrganizationRepository;
import java.util.List;
import java.util.UUID;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@ConditionalOnProperty(name = "SIP_AUTH_ENABLED", havingValue = "true")
@Transactional(readOnly = true)
public class FollowService {
    private final ProfileService profiles;
    private final UserRepository users;
    private final OrganizationRepository organizations;
    private final FollowRepository follows;

    public FollowService(
            ProfileService profiles,
            UserRepository users,
            OrganizationRepository organizations,
            FollowRepository follows) {
        this.profiles = profiles;
        this.users = users;
        this.organizations = organizations;
        this.follows = follows;
    }

    @Transactional
    public void follow(List<String> headers, String targetId, FollowRepository.Scope scope) {
        var follower = profiles.me(headers).id();
        var target = target(targetId, scope);
        if (scope == FollowRepository.Scope.USER && follower.equals(target))
            throw FollowFailure.self();
        follows.insertIfAbsent(scope, follower, target);
    }

    @Transactional
    public void unfollow(List<String> headers, String targetId, FollowRepository.Scope scope) {
        var follower = profiles.me(headers).id();
        follows.delete(scope, follower, target(targetId, scope));
    }

    public FollowStatusResponse status(
            List<String> headers, String targetId, FollowRepository.Scope scope) {
        var follower = profiles.me(headers).id();
        var target = target(targetId, scope);
        return new FollowStatusResponse(target, follows.exists(scope, follower, target));
    }

    private UUID target(String value, FollowRepository.Scope scope) {
        UUID id;
        try {
            id = UUID.fromString(value);
            if (!id.toString().equalsIgnoreCase(value)) throw FollowFailure.invalid();
        } catch (IllegalArgumentException | NullPointerException exception) {
            throw FollowFailure.invalid();
        }
        if (scope == FollowRepository.Scope.USER) {
            if (!users.existsById(id)) throw ProfileFailure.memberMissing();
        } else if (!organizations.existsById(id)) throw OrganizationFailure.missing();
        return id;
    }
}
