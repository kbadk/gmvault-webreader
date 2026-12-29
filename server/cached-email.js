const cacher = require('./cacher');

// Shared between the websocket handler and the attachment route, so opening an email and then
// downloading one of its attachments only parses the email once.
module.exports = {
	emailGet: cacher(require('./email/email-get')),
};
