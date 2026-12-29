const { join } = require('path');
const { Worker } = require('worker_threads');
const config = require('../../config.js');
const database = require('./database');

const SEARCH_LIMIT = 500;

// Opened before the worker starts, so that only one of them creates the tables.
const db = database.openDatabase(config.indexDir);

// `{ done, total }` while emails are being added to the index, otherwise null.
let progress = { done: 0, total: 0 };

new Worker(join(__dirname, 'worker.js'), { workerData: config })
	.on('message', message => progress = message);

module.exports = {
	emailCount: () => database.count(db),
	emailBrowse: (limit = 20, offset = 0) => database.browse(db, limit, offset),
	emailSearch: (query) => {
		const start = performance.now();
		const result = database.search(db, String(query), SEARCH_LIMIT);
		const duration = (performance.now() - start).toFixed(1);
		console.log((new Date).toLocaleTimeString(), 'Search', JSON.stringify(query), `${duration} ms,`,
			`${result.total} matches`);
		return result;
	},
	/** The saved part of an email, or undefined if it isn't in the index. */
	emailPreview: (path) => database.getPreview(db, path),
	indexProgress: () => progress,
};
