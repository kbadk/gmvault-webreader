// Worker thread that keeps the index up to date. Parsing emails is CPU-bound and would block the server's requests.
const { parentPort, workerData } = require('worker_threads');
const log = require('../log');
const { openDatabase } = require('./database');
const { createState, updateIndex } = require('./update');

const UPDATE_INTERVAL = 5 * 60 * 1000;

const db = openDatabase(workerData.indexDir);
const state = createState();

async function run() {
	try {
		await updateIndex(db, workerData.mailRoot, state, progress => parentPort.postMessage(progress));
	} catch (error) {
		log.error('Updating the index failed:', error);
	}
	parentPort.postMessage(null);
	setTimeout(run, UPDATE_INTERVAL);
}

run();
