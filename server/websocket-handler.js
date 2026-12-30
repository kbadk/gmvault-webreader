const { emailGet } = require('./cached-email');
const {
	emailCount, emailBrowse, emailSearch, emailNeighbours, emailPreview, indexProgress,
} = require('./search-index');
const { viewPreview } = require('./email/email-preview');
const viewEmail = require('./email/email-view');
const log = require('./log');
const config = require('../config.js');

/**
 * Browsers don't apply the same-origin policy to websockets, so without this check any website could connect and read
 * the mail. Behind a reverse proxy, `Host` is the upstream address, so `X-Forwarded-Host` is used when set.
 */
function isSameOrigin(req) {
	const origin = req.headers.origin;
	if (!origin) {
		// Not a browser.
		return true;
	}
	const host = (req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
	try {
		return new URL(origin).host === host;
	} catch (e) {
		return false;
	}
}

/** An email for the email view. If its file is missing, only the part saved in the index is returned. */
async function getEmail(filePath) {
	try {
		return viewEmail(await emailGet(config.mailRoot, filePath));
	} catch (error) {
		const preview = error.code === 'ENOENT' && emailPreview(filePath);
		if (!preview) {
			throw error;
		}
		return viewPreview(preview);
	}
}

module.exports = (ws, req) => {
	if (!isSameOrigin(req)) {
		log.info('Rejected websocket from', req.headers.origin);
		return ws.close(1008, 'Origin not allowed');
	}

	const send = (message) => {
		try {
			ws.send(JSON.stringify(message));
		} catch (e) {
			log.info('Closed websocket:', e.toString());
			ws.close();
		}
	};

	ws.on('message', (data) => {
		let msg;
		try {
			msg = JSON.parse(data);
		} catch (e) {
			return send({ error: 'Invalid JSON' });
		}
		// E.g. `null`, which would otherwise also fail in the error handler below.
		if (!msg || typeof msg !== 'object') {
			return send({ error: 'Invalid request' });
		}

		// Unhandled rejections make Node exit, so a single failed request (e.g. for an email that doesn't exist)
		// would otherwise take down the server.
		handleMessage(msg).catch((error) => {
			log.info('Request failed:', error.toString());
			send({ error: 'Request failed', token: msg.token });
		});
	});

	async function handleMessage(msg) {
		const reply = (result) => send({ payload: result, token: msg.token });

		const payload = msg.payload;

		switch (payload.type) {
			case 'count': {
				reply(emailCount());
				break;
			}

			case 'get': {
				reply(await getEmail(payload.filePath));
				break;
			}

			case 'browse': {
				reply(emailBrowse(payload.limit, payload.offset));
				break;
			}

			case 'search': {
				reply(emailSearch(payload.query, payload.limit, payload.offset));
				break;
			}

			case 'neighbours': {
				reply(emailNeighbours(payload.filePath, payload.query));
				break;
			}

			case 'progress': {
				reply(indexProgress());
				break;
			}

			default: {
				reply({ error: 'Invalid request' });
			}
		}
	}
};
