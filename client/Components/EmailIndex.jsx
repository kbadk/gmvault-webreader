/* eslint-disable react/prop-types */
import React from 'react';
import EmailSnippet from './EmailSnippet';

import EmailDatabase from '../emails';
import highlight from '../highlight';
import { decodeQuery, searchPath } from '../search-path';

const PROGRESS_INTERVAL = 2000;

export default class EmailIndex extends React.Component {
	state = {
		emailCount: '?'
	};
	PAGE_SIZE = 100;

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
					{page * this.PAGE_SIZE + 1}–{page * this.PAGE_SIZE + emails.length}
					&nbsp;of {total}
				</span>
				<button
					disabled={page === 0}
					onClick={() => this.setPage(page - 1)}>
					{this.prevIcon}
				</button>
				<button
					disabled={(page + 1) * this.PAGE_SIZE >= total}
					onClick={() => this.setPage(page + 1)}>
					{this.nextIcon}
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
			if (!query && emails && emails.length < this.PAGE_SIZE) {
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

		const offset = page * this.PAGE_SIZE;
		this.props.setLoading(true);
		const { emails, total } = query
			? await EmailDatabase.search(query, this.PAGE_SIZE, offset)
			: { emails: await EmailDatabase.browse(this.PAGE_SIZE, offset) };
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
		const { query } = this.state;
		this.props.history.push(`${query ? searchPath(query) : ''}/page/${page}`);
	}

	// Courtesy of Material Design Icons: https://material.io/tools/icons/?icon=search&style=baseline
	prevIcon = (<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
		<path d="M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z" />
		<path d="M0 0h24v24H0z" fill="none" />
	</svg>);

	// Courtesy of Material Design Icons: https://material.io/tools/icons/?icon=search&style=baseline
	nextIcon = (<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
		<path d="M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z" />
		<path d="M0 0h24v24H0z" fill="none" />
	</svg>);
}
