package edu.gatech.sip6321.search;

import java.util.List;
import org.springframework.data.domain.Slice;

public record SearchPage<T>(List<T> items, int page, int size, boolean hasNext) {
    static <T> SearchPage<T> of(Slice<T> slice, SearchQuery query) {
        return new SearchPage<>(slice.getContent(), query.page(), query.size(), slice.hasNext());
    }
}
