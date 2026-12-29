const { attachmentGroups } = require('./email-attachments');

// Characters of each email's text kept in the index, and how many of them the email listings show.
const TEXT_LENGTH = 1000;
const SNIPPET_LENGTH = 300;

/** The part of a parsed email that is kept in the index. */
function previewEmail(email) {
	const { from, to, date, subject, text } = email;
	return {
		from: from && from.value,
		to: to && to.value,
		date,
		subject,
		// Only names and types, largest first. Embedded and unused inline images don't count.
		attachments: attachmentGroups(email)
			.map((group, index) => group === 'attachment' && email.attachments[index])
			.filter(Boolean)
			.sort((a, b) => b.size - a.size)
			.map(({ filename, contentType }) => ({ filename, contentType })),
		text: text && text.substring(0, TEXT_LENGTH),
	};
}

/** What the email listings show of a preview. */
function listPreview({ from, date, subject, attachments, text }) {
	return {
		from,
		date,
		subject,
		attachments,
		snippet: text && text.substring(0, SNIPPET_LENGTH).replace(/\n/g, ' '),
	};
}

/** A preview in the format of email-view.js, for an email whose file is missing. */
function viewPreview({ from, to, date, subject, attachments, text = '' }) {
	return {
		missing: true,
		from: from && { value: from },
		to: to && { value: to },
		date,
		subject,
		attachments: attachments.map(attachment => ({ ...attachment, group: 'attachment' })),
		text: text.length < TEXT_LENGTH ? text : `${text}…`,
	};
}

module.exports = { previewEmail, listPreview, viewPreview };
