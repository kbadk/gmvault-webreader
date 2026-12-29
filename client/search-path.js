/**
 * Path of a search. The router's `history` decodes `%25` when navigating but doesn't encode it again, which would leave
 * an invalid URL for queries with a percent sign, so those are encoded twice.
 */
export const searchPath = query => `/search/${encodeURIComponent(query).replace(/%25/g, '%2525')}`;

/** Decode the query part of a search path, which the router may have decoded already. */
export const decodeQuery = query => {
	try {
		return decodeURIComponent(query);
	} catch (e) {
		return query;
	}
};
