const { readdir, stat } = require('fs/promises');
const { join } = require('path');
const readEmail = require('../email/email-read');
const { previewEmail } = require('../email/email-preview');
const log = require('../log');
const database = require('./database');
const { searchFields } = require('./search-text');

// Emails written per transaction. Emails become searchable when their batch is written.
const BATCH_SIZE = 100;

// Paths logged when files are missing.
const MAX_LOGGED_PATHS = 100;

/** Paths of all emails in a Gmvault backup, relative to `mailRoot`, newest first. */
async function listEmails(mailRoot) {
	const months = (await readdir(mailRoot)).filter(name => /^20\d{2}-(0[1-9]|1[0-2])$/.test(name));

	const emails = [];
	for (const month of months) {
		try {
			const files = await readdir(join(mailRoot, month));
			emails.push(...files.filter(name => /^\d+\.eml\.gz$/.test(name)).map(name => `${month}/${name}`));
		} catch (error) {
			if (error.code !== 'ENOTDIR') {
				throw error;
			}
			log.warn('Found misplaced file at', join(mailRoot, month));
		}
	}
	return emails.sort().reverse();
}

/** What `updateIndex` remembers between updates. */
const createState = () => ({
	// Emails that couldn't be parsed, and the version of the file that failed. Skipped until the file changes.
	broken: new Map(),
	// Emails that are in the index but have no file. Logged when they're added here.
	missing: new Set(),
});

/** Changes when a file is written to. */
async function fileVersion(path) {
	const { size, mtimeMs } = await stat(path);
	return `${size} ${mtimeMs}`;
}

/** Whether an email failed in an earlier update and its file hasn't changed since. */
async function isKnownBroken(broken, mailRoot, path) {
	if (!broken.has(path)) {
		return false;
	}
	try {
		return broken.get(path) === await fileVersion(join(mailRoot, path));
	} catch (error) {
		return false;
	}
}

function logMissing(paths) {
	if (paths.length === 0) {
		return;
	}
	const hidden = paths.length - MAX_LOGGED_PATHS;
	log.warn(`Missing files for ${paths.length} indexed emails:`, paths.slice(0, MAX_LOGGED_PATHS).join(', '),
		hidden > 0 ? `and ${hidden} more` : '');
}

/**
 * Add new emails in `mailRoot` to the index. Emails are recognized by path only, as Gmvault doesn't change an email
 * after saving it. Emails stay in the index when their files disappear. Emails that can't be indexed are logged. Those
 * that couldn't be read from disk are tried again in every update, and those that couldn't be parsed when they change.
 * @param {object} state From `createState`. Pass the same object to each update.
 * @param {function} onProgress Called with `{ done, total }`, counting the emails to add.
 */
async function updateIndex(db, mailRoot, state, onProgress = () => {}) {
	const found = await listEmails(mailRoot);
	const existing = new Set(found);
	database.restoreMissing(db, existing);
	const indexed = database.indexedPaths(db);

	if (found.length === 0 && indexed.size > 0) {
		log.warn('No emails in', mailRoot, '- keeping old index');
		return;
	}

	const missing = [...indexed.keys()].filter(path => !existing.has(path));
	logMissing(missing.filter(path => !state.missing.has(path)));
	state.missing = new Set(missing);

	const added = [];
	for (const path of found) {
		if (!indexed.get(path) && !await isKnownBroken(state.broken, mailRoot, path)) {
			added.push(path);
		}
	}

	const start = performance.now();
	let failed = 0;
	for (let done = 0; done < added.length; done += BATCH_SIZE) {
		onProgress({ done, total: added.length });
		const batch = [];
		for (const path of added.slice(done, done + BATCH_SIZE)) {
			let version;
			try {
				// Before reading, so that an email written to in the meantime is tried again.
				version = await fileVersion(join(mailRoot, path));
				const email = await readEmail(join(mailRoot, path));
				batch.push({ path, preview: previewEmail(email), ...searchFields(email) });
			} catch (error) {
				failed++;
				// Only file system errors have a `syscall`.
				if (!error.syscall) {
					state.broken.set(path, version);
				}
				log.warn(`Couldn't index ${path}:`, error.toString());
			}
		}
		database.add(db, batch);
	}
	if (added.length > 0) {
		const duration = ((performance.now() - start) / 1000).toFixed(1);
		log.info(`Added ${added.length - failed} emails to the index in ${duration} s, ${failed} failed`);
	}
}

module.exports = { createState, updateIndex };
