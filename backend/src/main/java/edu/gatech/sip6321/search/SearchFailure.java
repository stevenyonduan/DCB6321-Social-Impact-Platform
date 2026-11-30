package edu.gatech.sip6321.search;

final class SearchFailure extends RuntimeException {
    SearchFailure() {
        super("Supply a valid search query and pagination parameters.");
    }
}
