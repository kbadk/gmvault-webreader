// Used by the server to search, and by the client to highlight what a search matched.

// Soft hyphens, zero-width characters and other invisible characters that emails use for spacing. They would split
// the words they're in.
const INVISIBLE = '(?:\\u034F|[\\u00AD\\u200B-\\u200F\\u2060\\uFEFF])';

/** Make text comparable. Applied to both the indexed text and the search queries. */
function normalize(text) {
	return text.normalize('NFC').replace(new RegExp(INVISIBLE, 'g'), '').replace(/\s+/g, ' ').trim();
}

/** The words and "quoted phrases" in a search query. */
function searchTerms(query) {
	return [...normalize(query).matchAll(/"([^"]+)"|[^\s"]+/g)]
		.map(([word, phrase]) => (phrase || word).trim())
		.filter(Boolean);
}

module.exports = { INVISIBLE, normalize, searchTerms };
