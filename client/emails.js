const url = `${location.protocol === 'http:' ? 'ws' : 'wss'}://${location.host}${location.pathname}.ws`;

const RECONNECT_DELAY = 1000;

// Requests without a reply, by token.
const pending = new Map();

let ws;

/** Open a connection and send all requests that have no reply yet. */
const connect = () => {
	ws = new WebSocket(url);
	ws.onopen = () => pending.forEach(({ message }) => ws.send(message));
	ws.onmessage = ({ data }) => {
		const { token, payload, error } = JSON.parse(data);
		const request = pending.get(token);
		if (!request) {
			return;
		}
		pending.delete(token);
		if (error) request.reject(error);
		else request.accept(payload);
	};
	// Reverse proxies close idle connections (nginx after 60 seconds by default). `send` opens a new one when it's
	// needed, so only reconnect here if requests are waiting.
	ws.onclose = () => {
		if (pending.size > 0) {
			setTimeout(connect, RECONNECT_DELAY);
		}
	};
};

const send = (payload) => new Promise((accept, reject) => {
	const token = Math.random().toString(36).substring(2);
	const message = JSON.stringify({ payload, token });
	const isIdle = pending.size === 0;
	pending.set(token, { message, accept, reject });

	if (ws.readyState === WebSocket.OPEN) {
		ws.send(message);
	} else if (ws.readyState === WebSocket.CLOSED && isIdle) {
		// Otherwise `onclose` is already reconnecting for the other requests.
		connect();
	}
});

connect();

const count = () => send({ type: 'count' });
const browse = (limit, offset) => send({ type: 'browse', limit, offset });
const search = (query, limit, offset) => send({ type: 'search', query, limit, offset });
const progress = () => send({ type: 'progress' });
const get = (filePath) => send({ type: 'get', filePath });
const neighbours = (filePath, query) => send({ type: 'neighbours', filePath, query });

export default {
	count, browse, search, progress, get, neighbours
};
