const { spawn } = require('child_process');
const { mkdtempSync, readdirSync, readFileSync, rmSync } = require('fs');
const { createServer } = require('net');
const { tmpdir } = require('os');
const { join } = require('path');
const WebSocket = require('ws');

const ROOT = join(__dirname, '..', '..');
const MAILBOX = join(ROOT, 'test', 'mailbox');

/** Path of an email in test/mailbox, relative to it (e.g. `2026-02/1234.eml.gz`), found by its subject. */
function emailPath(subject) {
	for (const month of readdirSync(MAILBOX)) {
		for (const file of readdirSync(join(MAILBOX, month)).filter(name => name.endsWith('.meta'))) {
			if (JSON.parse(readFileSync(join(MAILBOX, month, file))).subject === subject) {
				return `${month}/${file.replace(/\.meta$/, '.eml.gz')}`;
			}
		}
	}
	throw new Error(`No email with subject ${JSON.stringify(subject)}`);
}

function freePort() {
	return new Promise((resolve, reject) => {
		const server = createServer().listen(0, () => {
			const { port } = server.address();
			server.close(() => resolve(port));
		}).on('error', reject);
	});
}

/** Ask the server at `url` whether its index is complete. */
function isIndexed(url) {
	return new Promise((resolve, reject) => {
		const ws = new WebSocket(`${url.replace(/^http/, 'ws')}.ws`);
		ws.on('open', () => ws.send(JSON.stringify({ payload: { type: 'progress' } })));
		ws.on('message', data => {
			ws.close();
			resolve(JSON.parse(data).payload === null);
		});
		ws.on('error', reject);
	});
}

/** Start the app on test/mailbox, with a new index. Resolves once all emails are indexed. */
async function startServer(env = {}) {
	const port = await freePort();
	const indexDir = mkdtempSync(join(tmpdir(), 'gmvault-webreader-index-'));
	const child = spawn(process.execPath, [join(ROOT, 'server', 'index.js')], {
		env: { ...process.env, MAIL_ROOT: MAILBOX, PORT: String(port), WEB_ROOT: '/', INDEX_DIR: indexDir, ...env },
		stdio: ['ignore', 'ignore', 'pipe'],
	});
	let stderr = '';
	child.stderr.on('data', data => stderr += data);

	const webRoot = env.WEB_ROOT || '/';
	const url = `http://localhost:${port}${webRoot}`;
	for (let attempt = 0; ; attempt++) {
		if (child.exitCode !== null) {
			throw new Error(`Server exited with ${child.exitCode}: ${stderr}`);
		}
		try {
			if (await isIndexed(url)) {
				break;
			}
		} catch (e) {
			// Not listening yet.
		}
		if (attempt > 100) {
			throw new Error(`Server didn't start: ${stderr}`);
		}
		await new Promise(resolve => setTimeout(resolve, 50));
	}

	return {
		url,
		host: `localhost:${port}`,
		isRunning: () => child.exitCode === null,
		stop: async () => {
			if (child.exitCode === null) {
				await new Promise(resolve => {
					child.once('exit', resolve);
					child.kill();
				});
			}
			rmSync(indexDir, { recursive: true });
		},
	};
}

module.exports = { MAILBOX, emailPath, startServer };
