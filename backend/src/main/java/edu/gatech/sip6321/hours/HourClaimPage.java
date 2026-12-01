package edu.gatech.sip6321.hours;

import java.util.List;

public record HourClaimPage<T>(List<T> items, int page, int size, boolean hasNext) {}
