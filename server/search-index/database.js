const { mkdirSync } = require('fs');
const { join } = require('path');
const { DatabaseSync } = require('node:sqlite');
const { listPreview } = require('../email/email-preview');
const { previewSearchFields } = require('./search-text');
const { searchTerms } = require('../../shared/search-terms');

// Increase when the schema, or the contents of `preview`, `text` or `links`, change. The index is then rebuilt.
// Emails whose files are missing keep their old preview, so the code that reads previews must accept older ones.
const VERSION = 1;

// `email` holds the previews from email-preview.js. `complete` is 0 for emails indexed from their old preview, because
// their file was missing when the index was rebuilt. `old_email` has the previews from before a rebuild, until
// `restoreMissing` has run. `search` has the searchable text under the same rowid. It is contentless: only the index is
// stored, not the text.
const SCHEMA = `
	DROP TABLE IF EXISTS email;
	DROP TABLE IF EXISTS search_trigram;
	DROP TABLE IF EXISTS search;
	CREATE TABLE email (id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE, preview TEXT NOT NULL,
		complete INTEGER NOT NULL);
	CREATE VIRTUAL TABLE search USING fts5(text, links, content='', contentless_delete=1, tokenize='trigram');
	CREATE VIRTUAL TABLE search_trigram USING fts5vocab(search, 'row');
	PRAGMA user_version = ${VERSION};
`;

/** Open the index in `indexDir`, creating it if it's missing or from another version. */
function openDatabase(indexDir) {
	mkdirSync(indexDir, { recursive: true });
	const db = new DatabaseSync(join(indexDir, 'index.sqlite'));
	// WAL lets the server read while the indexer writes.
	db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
	if (db.prepare('PRAGMA user_version').get().user_version !== VERSION) {
		transaction(db, () => {
			if (tableExists(db, 'email')) {
				db.exec(`
					CREATE TABLE IF NOT EXISTS old_email (path TEXT PRIMARY KEY, preview TEXT NOT NULL);
					INSERT OR REPLACE INTO old_email SELECT path, preview FROM email;
				`);
			}
			db.exec(SCHEMA);
		});
	}
	return db;
}

function transaction(db, fn) {
	db.exec('BEGIN IMMEDIATE');
	try {
		fn();
		db.exec('COMMIT');
	} catch (error) {
		db.exec('ROLLBACK');
		throw error;
	}
}

function tableExists(db, name) {
	return db.prepare('SELECT 1 FROM sqlite_master WHERE type = \'table\' AND name = ?').get(name) !== undefined;
}

const quote = text => `"${text.replace(/"/g, '""')}"`;

/**
 * Turn a search query into an FTS5 expression that requires every word, and every "quoted phrase", to be in the email.
 * Link host names are only searched for terms with a dot. Otherwise, e.g. `facebook` would match every newsletter that
 * links to its Facebook page.
 * Returns undefined if nothing can match.
 */
function matchExpression(db, query) {
	const expressions = searchTerms(query).map(term => {
		const columns = term.includes('.') ? '{text links}' : '{text}';
		if (Array.from(term).length >= 3) {
			return `${columns} : ${quote(term)}`;
		}
		// Too short for the trigram index, so match any trigram that starts with it.
		const start = term.toLowerCase();
		const trigrams = db.prepare('SELECT term FROM search_trigram WHERE term >= ? AND term < ?')
			.all(start, `${start}\u{10FFFF}`);
		return trigrams.length > 0 && `${columns} : (${trigrams.map(({ term }) => quote(term)).join(' OR ')})`;
	});

	return expressions.length > 0 && expressions.every(Boolean) ? expressions.join(' AND ') : undefined;
}

const toEmail = ({ path, preview }) => ({ path, ...listPreview(JSON.parse(preview)) });

/** Emails that match `query`, newest first, and the total number of matches. */
function search(db, query, limit, offset = 0) {
	const expression = matchExpression(db, query);
	if (!expression) {
		return { emails: [], total: 0 };
	}
	const emails = db.prepare(`
		SELECT path, preview FROM email
		WHERE id IN (SELECT rowid FROM search WHERE search MATCH ?)
		ORDER BY path DESC LIMIT ? OFFSET ?
	`).all(expression, limit, offset).map(toEmail);
	const total = db.prepare('SELECT count(*) AS count FROM search WHERE search MATCH ?').get(expression).count;
	return { emails, total };
}

/** All emails, newest first. */
function browse(db, limit, offset) {
	return db.prepare('SELECT path, preview FROM email ORDER BY path DESC LIMIT ? OFFSET ?')
		.all(limit, offset).map(toEmail);
}

function count(db) {
	return db.prepare('SELECT count(*) AS count FROM email').get().count;
}

/**
 * The emails before and after an email in the inbox, or in the results of `query` if there is one: `newer` and `older`
 * are paths, or null at the ends, and `position` is the number of newer emails.
 */
function neighbours(db, path, query) {
	const select = `
		SELECT min(path) FILTER (WHERE path > :path) AS newer,
			max(path) FILTER (WHERE path < :path) AS older,
			count(*) FILTER (WHERE path > :path) AS position
		FROM email
	`;
	if (!query) {
		return db.prepare(select).get({ path });
	}
	const expression = matchExpression(db, query);
	if (!expression) {
		return { newer: null, older: null, position: 0 };
	}
	return db.prepare(`${select} WHERE id IN (SELECT rowid FROM search WHERE search MATCH :expression)`)
		.get({ path, expression });
}

/** The preview of one email, or undefined if it isn't in the index. */
function getPreview(db, path) {
	const row = db.prepare('SELECT preview FROM email WHERE path = ?').get(path);
	return row && JSON.parse(row.preview);
}

/** All indexed emails, as a map from path to whether the email is completely indexed. */
function indexedPaths(db) {
	return new Map(db.prepare('SELECT path, complete FROM email').all()
		.map(({ path, complete }) => [path, complete === 1]));
}

/** Add or replace emails, given as `{ path, preview, text, links }`. */
function add(db, emails, { complete = true } = {}) {
	const deleteSearch = db.prepare('DELETE FROM search WHERE rowid = (SELECT id FROM email WHERE path = ?)');
	const deleteEmail = db.prepare('DELETE FROM email WHERE path = ?');
	const insertEmail = db.prepare('INSERT INTO email (path, preview, complete) VALUES (?, ?, ?)');
	const insertSearch = db.prepare('INSERT INTO search (rowid, text, links) VALUES (?, ?, ?)');
	// `run` always returns the connection's last inserted rowid. After a delete from `search`, that can be one of FTS5's
	// internal rowids, which are too large for a number and make Node 26 throw.
	for (const statement of [deleteSearch, deleteEmail, insertEmail, insertSearch]) {
		statement.setReadBigInts(true);
	}
	transaction(db, () => {
		for (const { path, preview, text, links } of emails) {
			deleteSearch.run(path);
			deleteEmail.run(path);
			const { lastInsertRowid } = insertEmail.run(path, JSON.stringify(preview), Number(complete));
			insertSearch.run(lastInsertRowid, text, links);
		}
	});
}

/**
 * After a rebuild, add the emails from the old index whose files are missing.
 * @param {Set} existing Paths of the emails that have a file.
 */
function restoreMissing(db, existing) {
	if (!tableExists(db, 'old_email')) {
		return;
	}
	const emails = db.prepare('SELECT path, preview FROM old_email').all()
		.filter(({ path }) => !existing.has(path))
		.map(({ path, preview }) => ({ path, preview: JSON.parse(preview) }))
		.map(email => ({ ...email, ...previewSearchFields(email.preview) }));
	add(db, emails, { complete: false });
	db.exec('DROP TABLE old_email');
}

module.exports = { openDatabase, search, browse, count, neighbours, getPreview, indexedPaths, add, restoreMissing };
