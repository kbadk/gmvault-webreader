const { domainToUnicode } = require('url');
const { htmlToText } = require('html-to-text');
const { normalize } = require('../../shared/search-terms');

const HTML_OPTIONS = {
	wordwrap: false,
	formatters: {
		// Shows only the text of a link, and adds its address to the `links` array given as metadata.
		collectLink: (element, walk, builder) => {
			builder.metadata.links.push(element.attribs.href);
			walk(element.children, builder);
		},
	},
	selectors: [
		{ selector: 'img', format: 'skip' },
		{ selector: 'title', format: 'skip' },
		{ selector: 'a', format: 'inline' },
		{ selector: 'a[href]', format: 'collectLink' },
		// The default runs the text of neighbouring cells together.
		{ selector: 'td', format: 'block' },
		{ selector: 'th', format: 'block' },
	],
};

/** The host name of a web address, or undefined for other addresses (e.g. `mailto:`) and invalid ones. */
function hostName(address) {
	try {
		const { protocol, hostname } = new URL(address);
		return /^https?:$/.test(protocol) ? domainToUnicode(hostname) || hostname : undefined;
	} catch (e) {
		return undefined;
	}
}

/** The visible text of an email's body, without markup and images, and the unique host names it links to. */
function parseBody(email) {
	const links = [];
	// mailparser also adds plain-text parts to `html`, except when they're an alternative version of the HTML.
	const text = email.html && htmlToText(email.html, HTML_OPTIONS, { links });
	return {
		body: text && text.trim() ? text : email.text,
		hosts: [...new Set(links.map(hostName))],
	};
}

// Normalized queries have no double spaces, so a phrase can't match across two values. The spaces also make the last
// two characters of each value start a trigram, which `matchExpression` in database.js relies on.
const joinValues = values => values
	.map(value => normalize(value || ''))
	.filter(Boolean)
	.map(value => `${value}  `)
	.join('');

/**
 * What a search can match in a parsed email.
 * - `text`: subject, senders, recipients, attachment names and body.
 * - `links`: host names of the links in the body.
 */
function searchFields(email) {
	const { body, hosts } = parseBody(email);
	const addresses = ['from', 'to', 'cc', 'bcc']
		.flatMap(field => email[field] || [])
		.map(({ text }) => text);

	return {
		text: joinValues([
			email.subject,
			...addresses,
			...email.attachments.map(({ filename }) => filename),
			body,
		]),
		links: joinValues(hosts),
	};
}

/** `searchFields` for an email of which only the preview is left. */
function previewSearchFields({ from, to, subject, attachments, text }) {
	const addresses = [...(from || []), ...(to || [])].flatMap(({ name, address }) => [name, address]);
	return {
		text: joinValues([subject, ...addresses, ...attachments.map(({ filename }) => filename), text]),
		links: '',
	};
}

module.exports = { searchFields, previewSearchFields };
