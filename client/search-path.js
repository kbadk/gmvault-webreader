/**
 * Path of a search. The router's `history` decodes `%25` when navigating but doesn't encode it again, which would leave
 * an invalid URL for queries with a percent sign, so those are encoded twice.
 */
export const searchPath = query => `/search/${encodeURIComponent(query).replace(/%25/g, '%2525')}`;

/** Path of a page of the inbox, or of a search if there's a query. The first page is 0. */
export const listPath = (query, page) => `${query ? searchPath(query) : ''}/page/${page}`;

/** URL fragment of an email opened from a search, which makes the email view highlight the query. */
export const searchHash = query => query ? `#${encodeURIComponent(query)}` : '';

/** Decode the query in a search path or fragment, which the router may have decoded already. */
export const decodeQuery = query => {
	try {
		return decodeURIComponent(query);
	} catch (e) {
		return query;
	}
};
