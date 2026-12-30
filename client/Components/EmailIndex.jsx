/* eslint-disable react/prop-types */
import React from 'react';
import EmailSnippet from './EmailSnippet';
import { nextIcon, prevIcon } from './icons';

import EmailDatabase from '../emails';
import highlight from '../highlight';
import { decodeQuery, listPath } from '../search-path';

// EmailView.jsx also uses this, to return to the page an email is on.
export const PAGE_SIZE = 100;

const PROGRESS_INTERVAL = 2000;

export default class EmailIndex extends React.Component {
	state = {
		emailCount: '?'
	};

	constructor(...args) {
		super(...args);
		this.setPage = this.setPage.bind(this);
	}

	componentDidMount() {
		this.getEmailCount();
		this.updateProgress();
		this.loadPage();
	}

	componentDidUpdate() {
		this.loadPage();
		if (this.listing) {
			highlight(this.listing, this.state.query);
		}
	}

	componentWillUnmount() {
		clearTimeout(this.progressTimer);
		this.unmounted = true;
	}

	render() {
		// Quoted, to show that it's a search.
		const { query: urlQuery } = this.urlParams();
		document.title = urlQuery ? `Gmvault: "${urlQuery}"` : 'Gmvault: Inbox';

		const { emails, page, query, progress } = this.state;
		if (!emails) {
			return (<div id="EmailView"></div>);
		}

		const total = query ? this.state.total : this.state.emailCount;

		return (<div id="EmailIndex">
			<div id="actionBar" style={{ display: total === 0 && 'none' }}>
				<span>
					{page * PAGE_SIZE + 1}–{page * PAGE_SIZE + emails.length}
					&nbsp;of {total}
				</span>
				<button
					disabled={page === 0}
					onClick={() => this.setPage(page - 1)}>
					{prevIcon}
				</button>
				<button
					disabled={(page + 1) * PAGE_SIZE >= total}
					onClick={() => this.setPage(page + 1)}>
					{nextIcon}
				</button>
			</div>
			{progress && progress.total > 0 && <div className="notice">
				Indexed {progress.done} of {progress.total} new emails
			</div>}
			<div id="emailListing" ref={element => this.listing = element}>
				{ emails.map((email) => (<EmailSnippet key={email.path} email={email} query={query} />)) }
			</div>
		</div>);
	}

	/** The search query, if any, and page number in the URL. The first page is 0. */
	urlParams() {
		const { query, num } = this.props.match.params;
		return { query: query && decodeQuery(query), page: Number(num) || 0 };
	}

	/** Show the progress, and update the email count, until all emails are indexed. */
	async updateProgress() {
		const progress = await EmailDatabase.progress();
		if (this.unmounted) {
			return;
		}
		if (progress || this.state.progress) {
			this.getEmailCount();
			const { emails, query } = this.state;
			if (!query && emails && emails.length < PAGE_SIZE) {
				this.loadPage(true);
			}
		}
		this.setState({ progress });
		if (progress) {
			this.progressTimer = setTimeout(() => this.updateProgress(), PROGRESS_INTERVAL);
		}
	}

	async getEmailCount() {
		const count = await EmailDatabase.count();
		this.setState({
			emailCount: count
		});
	}

	/** Load the emails for the current URL, unless they're already loaded or loading. */
	async loadPage(reload = false) {
		const { query, page } = this.urlParams();
		const key = JSON.stringify([query, page]);
		if (this.pageKey === key && !reload) {
			return;
		}
		this.pageKey = key;

		const offset = page * PAGE_SIZE;
		this.props.setLoading(true);
		const { emails, total } = query
			? await EmailDatabase.search(query, PAGE_SIZE, offset)
			: { emails: await EmailDatabase.browse(PAGE_SIZE, offset) };
		// Skip the reply if the URL has changed in the meantime.
		if (this.pageKey !== key) {
			return;
		}
		this.props.setLoading(false);
		if (!this.unmounted) {
			this.setState({ emails, total, query, page });
		}
	}

	setPage(page) {
		this.props.history.push(listPath(this.state.query, page));
	}
}
