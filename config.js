const { join } = require('path');
const { env } = require('process');

module.exports = {
	// Subfolder this app is deployed. If noy behind a proxy, this will just be `/`.
	webRoot: env.WEB_ROOT || '/',

	// Listening port.
	port: env.PORT || 6114,

	// Path to database, specifically the `db` folder in the GMvault backup.
	mailRoot: env.MAIL_ROOT || '/db',

	// Directory for the search index. It's created from the backup, and can be deleted to rebuild it.
	indexDir: env.INDEX_DIR || join(__dirname, 'index'),

	// Set in the Docker image. Logs a warning if `indexDir` isn't a mounted volume.
	inContainer: env.IN_CONTAINER === '1',
};
