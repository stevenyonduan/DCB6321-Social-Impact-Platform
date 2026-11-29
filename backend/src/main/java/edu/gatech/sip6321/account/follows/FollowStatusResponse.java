package edu.gatech.sip6321.account.follows;

import java.util.UUID;

public record FollowStatusResponse(UUID targetId, boolean following) {}
