import React from 'react';
import EmailFrame from './EmailFrame';
import { PAGE_SIZE } from './EmailIndex';
import { backIcon, nextIcon, prevIcon } from './icons';
import { formatLongDate } from '../time-helper';
import EmailDatabase from '../emails';
import highlight from '../highlight';
import { decodeQuery, listPath, searchHash } from '../search-path';

// Attachment groups as set by server/email/email-attachments.js, in the order they're shown.
const ATTACHMENT_GROUPS = [
	['attachment', 'Attachments'],
	['unused', 'Unused inline images'],
	['embedded', 'Embedded in message'],
];

export default class EmailView extends React.Component {
	state = {};

	render() {
		const { email, emailPath, error } = this.state;

		if (error) {
			document.title = 'Gmvault: Email not found';
			return (<div id="EmailView">
				<div id="metaData">
					{this.backButton()}
					{this.neighbourButtons()}
				</div>
				<p id="error">This email couldn't be loaded.</p>
			</div>);
		}

		if (!email) {
			return (<div id="EmailView"></div>);
		}

		document.title = email.subject;

		return (<div id="EmailView" ref={element => this.element = element}>
			<div id="metaData">
				<div>
					{this.backButton()}
					<div id="addresses">
						<div id="senders">{this.emailsToString(email.from)}</div>
						<div id="recipients">to: {this.emailsToString(email.to)}</div>
					</div>
				</div>
				<div id="navigation">
					<div id="date">{formatLongDate(email.date)}</div>
					{this.neighbourButtons()}
				</div>
			</div>
			<div id="emailContents">
				<h2>{email.subject}</h2>
				{email.missing && <p id="missing">
					The mail file is missing. This is the preview saved in the index.
				</p>}
				<EmailFrame key={emailPath} email={email} emailPath={emailPath} query={this.query()} />
				{this.attachmentList(email)}
			</div>
		</div>);
	}

	componentDidMount() {
		this.load();
	}

	componentDidUpdate() {
		this.load();
		if (this.element) {
			highlight(this.element, this.query());
		}
	}

	componentWillUnmount() {
		this.unmounted = true;
	}

	/** Path of the email in the URL, e.g. `2026-01/123.eml.gz`. */
	emailPath() {
		const { path, name } = this.props.match.params;
		return `${path}/${name}`;
	}

	/** The query of the search the email was opened from, if any, from the URL's fragment. */
	query() {
		return decodeQuery(this.props.location.hash.substring(1));
	}

	/** Load what the URL refers to, unless it's already loaded or loading. */
	load() {
		const emailPath = this.emailPath();
		if (this.loadingPath !== emailPath) {
			this.loadingPath = emailPath;
			this.getEmail(emailPath);
		}

		const neighboursKey = JSON.stringify([emailPath, this.query()]);
		if (this.neighboursKey !== neighboursKey) {
			this.neighboursKey = neighboursKey;
			this.getNeighbours(neighboursKey, emailPath, this.query());
		}
	}

	async getEmail(emailPath) {
		// Getting an email is usually very fast. To avoid a spinner flashing,
		// we wait for 0.5s, and only then add the spinner if the email
		// hasn't loaded.
		const timeout = setTimeout(function(setLoading) {
			setLoading(true);
		}, 500, this.props.setLoading);

		let result;
		try {
			result = { email: await EmailDatabase.get(emailPath), error: false };
		} catch (e) {
			result = { email: undefined, error: true };
		}
		clearTimeout(timeout);

		// Skip the reply if another email has been opened in the meantime.
		if (this.loadingPath !== emailPath) {
			return;
		}
		this.props.setLoading(false);
		if (!this.unmounted) {
			const isFirst = !this.state.emailPath;
			this.setState({ ...result, emailPath });
			if (!isFirst) {
				window.scrollTo(0, 0);
			}
		}
	}

	async getNeighbours(key, emailPath, query) {
		// The previous email's neighbours would be wrong for this one.
		this.setState({ neighbours: undefined });
		const neighbours = await EmailDatabase.neighbours(emailPath, query);
		if (!this.unmounted && this.neighboursKey === key) {
			this.setState({ neighbours });
		}
	}

	/** Return to the page of the inbox or search that the email is on. */
	goToList() {
		const { history, location } = this.props;
		// Going back keeps the scroll position, but only leads to the list if the email was opened from it.
		if (history.action === 'PUSH' && !location.state?.isNeighbour) {
			return history.goBack();
		}
		const { neighbours } = this.state;
		history.push(listPath(this.query(), neighbours ? Math.floor(neighbours.position / PAGE_SIZE) : 0));
	}

	goToEmail(emailPath) {
		this.props.history.push(`/view/${emailPath}${searchHash(this.query())}`, { isNeighbour: true });
	}

	backButton() {
		return (<button id="back" title="Back to the list" onClick={() => this.goToList()}>{backIcon}</button>);
	}

	neighbourButtons() {
		const { newer, older } = this.state.neighbours || {};
		return (<div id="neighbours">
			<button title="Newer" disabled={!newer} onClick={() => this.goToEmail(newer)}>{prevIcon}</button>
			<button title="Older" disabled={!older} onClick={() => this.goToEmail(older)}>{nextIcon}</button>
		</div>);
	}

	attachmentList(email) {
		// Largest first, as they're probably the most important.
		const attachments = email.attachments
			.map((attachment, index) => ({ ...attachment, index }))
			.sort((a, b) => b.size - a.size);

		if (!attachments.length) {
			return null;
		}

		return (<div id="attachments">
			{ATTACHMENT_GROUPS.map(([group, title]) => {
				const groupAttachments = attachments.filter(attachment => attachment.group === group);
				return groupAttachments.length > 0 && (<div key={group}>
					<h3>{title}</h3>
					<ul>
						{groupAttachments.map(({ index, filename = `attachment-${index}`, size }) => (
							<li key={index}>
								{email.missing ? filename : <>
									<a href={`attachment/${this.state.emailPath}/${index}`} title={filename}>
										{this.splitFilename(filename).map((part, i) => <span key={i}>{part}</span>)}
									</a>
									<span className="size">({this.formatSize(size)})</span>
								</>}
							</li>
						))}
					</ul>
				</div>);
			})}
		</div>);
	}

	/**
	 * Split a filename in two, so the first part can be truncated with an ellipsis, while the end and the extension
	 * stay visible.
	 */
	splitFilename(filename) {
		const chars = Array.from(filename);
		const extension = filename.match(/\.[^.]{1,10}$/);
		const tailLength = Math.max(10, extension ? extension[0].length + 4 : 0);
		if (chars.length <= tailLength) {
			return [filename];
		}
		return [chars.slice(0, -tailLength).join(''), chars.slice(-tailLength).join('')];
	}

	formatSize(bytes) {
		const units = ['B', 'KB', 'MB', 'GB'];
		let unit = 0;
		while (bytes >= 1024 && unit < units.length - 1) {
			bytes /= 1024;
			unit++;
		}
		return `${unit ? bytes.toFixed(1) : bytes} ${units[unit]}`;
	}

	emailsToString(emails) {
		return emails && emails.value.map(email => (
			<span key={email.address}><strong>{email.name}</strong>
				&nbsp;<span>&lt;{email.address}&gt;</span>&nbsp;
			</span>
		));
	}
}
