const assert = require('node:assert/strict');
const { cpSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } = require('fs');
const { tmpdir } = require('os');
const { join } = require('path');
const { after, before, describe, test } = require('node:test');
const { gzipSync } = require('zlib');

const { openBrowser } = require('../helpers/browser');
const { MAILBOX, emailPath, startServer } = require('../helpers/server');

let server, browser, context, page;
before(async () => {
	server = await startServer();
	({ browser, context, page } = await openBrowser());
});
after(async () => {
	// Either is undefined if `before` failed. A server left running would keep the tests from exiting.
	await browser?.close();
	await server?.stop();
});

const frame = () => page.frameLocator('#EmailFrame');
const frameHeight = () => page.evaluate(() => parseInt(document.getElementById('EmailFrame').style.height));

/** A mailbox with one HTML email per entry in `emails`, in 2026-01/1.eml.gz, 2026-01/2.eml.gz and so on. */
function mailbox(emails) {
	const root = mkdtempSync(join(tmpdir(), 'gmvault-webreader-'));
	mkdirSync(join(root, '2026-01'));
	emails.forEach((html, i) => writeFileSync(join(root, '2026-01', `${i + 1}.eml.gz`), gzipSync(
		'From: a@example.com\r\nTo: b@example.com\r\nSubject: Layout\r\nDate: Thu, 01 Jan 2026 10:00:00 +0000\r\n'
		+ `MIME-Version: 1.0\r\nContent-Type: text/html; charset=utf-8\r\n\r\n${html}\r\n`)));
	return root;
}

async function openEmail(subject) {
	await page.goto(`${server.url}view/${emailPath(subject)}`);
	await page.waitForSelector('#EmailFrame');
	// The iframe is written and shown asynchronously.
	await page.waitForFunction(() => document.getElementById('EmailFrame').style.opacity === '1');
}

describe('email iframe', () => {
	test('doesn\'t run scripts from the email', async () => {
		await openEmail('Your mailbox is 99.9% full');
		assert.equal(await frame().locator('#hello').textContent(), 'Your mailbox has used 14.98 GB of 15 GB.');
		await frame().locator('#js').click();
		// Past the email's 1 second `<meta http-equiv="refresh">`.
		await page.waitForTimeout(1500);
		assert.equal(await page.evaluate(() => window.ATTACK), undefined);
		assert.equal(await page.evaluate(() => document.getElementById('EmailFrame').contentWindow.ATTACK), undefined);
		assert.ok(page.url().endsWith(emailPath('Your mailbox is 99.9% full')));
	});

	test('loads embedded images and sizes the frame to the email', async () => {
		await openEmail('Your statement for February 2026');
		const image = frame().locator('img');
		await image.evaluate(img => img.complete || new Promise(resolve => img.onload = resolve));
		assert.equal(await image.evaluate(img => img.naturalWidth), 560);
		const path = emailPath('Your statement for February 2026');
		assert.match(await image.getAttribute('src'), new RegExp(`/attachment/${path}/0$`));
		assert.ok(await page.evaluate(() => parseInt(document.getElementById('EmailFrame').style.height)) > 200);
	});

	test('opens links in a new tab', async () => {
		// The test mailbox's domains don't exist, so answer for them.
		await context.route('https://retroclub.example/**', route => route.fulfill({ body: 'Meetup' }));
		await openEmail('C64 meetup on Saturday');
		const [popup] = await Promise.all([context.waitForEvent('page'), frame().locator('a').click()]);
		await popup.waitForLoadState();
		assert.equal(popup.url(), 'https://retroclub.example/meetup');
		await popup.close();
	});
});

describe('email frame size', () => {
	let layoutServer, root;
	before(async () => {
		root = mailbox([
			'<html><head><style>html, body { height: 100%; }</style></head><body><p>Short</p></body></html>',
			`<p>${'A long paragraph that wraps onto more lines in a narrow window. '.repeat(40)}</p>`,
			'<div style="min-height: 100vh; margin-bottom: 10px">Tall</div>',
		]);
		layoutServer = await startServer({ MAIL_ROOT: root });
	});
	after(async () => {
		await page.setViewportSize({ width: 1280, height: 800 });
		await layoutServer.stop();
		rmSync(root, { recursive: true });
	});

	const open = async n => {
		await page.goto(`${layoutServer.url}view/2026-01/${n}.eml.gz`);
		await page.waitForFunction(() => document.getElementById('EmailFrame')?.style.opacity === '1');
	};

	test('doesn\'t grow with an email that is 100% high', async () => {
		await open(1);
		const height = await frameHeight();
		await page.waitForTimeout(1000);
		assert.equal(await frameHeight(), height);
		assert.ok(height < 200, `${height}px`);
	});

	test('shrinks when the window gets wider', async () => {
		await page.setViewportSize({ width: 500, height: 800 });
		await open(2);
		const narrow = await frameHeight();
		await page.setViewportSize({ width: 1280, height: 800 });
		await page.waitForTimeout(300);
		assert.ok(await frameHeight() < narrow, `${await frameHeight()}px, was ${narrow}px`);
	});

	test('stops growing with an email sized in vh', async () => {
		await open(3);
		await page.waitForTimeout(1500);
		const height = await frameHeight();
		await page.waitForTimeout(500);
		assert.equal(await frameHeight(), height);
	});
});

describe('missing emails', () => {
	test('show an error instead of a spinner', async () => {
		await page.goto(`${server.url}view/2026-01/1.eml.gz`);
		assert.equal(await page.locator('#error').textContent(), 'This email couldn\'t be loaded.');
		// Past the 0.5 seconds after which the spinner is shown.
		await page.waitForTimeout(800);
		assert.equal(await page.locator('#spinnerWrapper').isVisible(), false);
		assert.equal(await page.title(), 'Gmvault: Email not found');
	});
});

describe('email frame scrolling', () => {
	let scrollServer, root, scrollBrowser, scrollPage;
	before(async () => {
		const text = '<p>Line</p>'.repeat(100);
		root = mailbox([
			`<style>body { width: 100% !important; }</style>${text}`,
			`<table width="2000"><tr><td>${text}</td></tr></table>`,
		]);
		scrollServer = await startServer({ MAIL_ROOT: root });
		({ browser: scrollBrowser, page: scrollPage } = await openBrowser({ scrollbars: true }));
	});
	after(async () => {
		await scrollBrowser?.close();
		await scrollServer?.stop();
		rmSync(root, { recursive: true });
	});

	/** Open an email, scroll with the mouse over its frame, and measure how far things can or did scroll. */
	const scroll = async n => {
		await scrollPage.goto(`${scrollServer.url}view/2026-01/${n}.eml.gz`);
		await scrollPage.waitForFunction(() => document.getElementById('EmailFrame')?.style.opacity === '1');
		await scrollPage.mouse.move(640, 400);
		await scrollPage.mouse.wheel(0, 300);
		await scrollPage.waitForTimeout(300);
		return scrollPage.evaluate(() => {
			const frame = document.getElementById('EmailFrame').contentWindow;
			const { scrollWidth, clientWidth, scrollHeight, clientHeight } = frame.document.documentElement;
			return {
				page: window.scrollY,
				frame: frame.scrollY,
				hiddenWidth: scrollWidth - clientWidth,
				hiddenHeight: scrollHeight - clientHeight,
			};
		});
	};

	test('has no scrollbars for an email that is 100% wide', async () => {
		assert.deepEqual(await scroll(1), { page: 300, frame: 0, hiddenWidth: 0, hiddenHeight: 0 });
	});

	test('only scrolls sideways for an email that is wider than the window', async () => {
		const { hiddenWidth, ...vertical } = await scroll(2);
		assert.deepEqual(vertical, { page: 300, frame: 0, hiddenHeight: 0 });
		assert.ok(hiddenWidth > 500, `${hiddenWidth}px`);
	});
});

describe('websocket', () => {
	test('reconnects when the connection has been closed', async () => {
		const sockets = [];
		await page.routeWebSocket(/\.ws$/, ws => {
			ws.connectToServer();
			sockets.push(ws);
		});
		await page.goto(server.url);
		await page.waitForSelector('.EmailSnippet');
		await sockets[0].close();

		await page.click('.EmailSnippet a');
		await page.waitForSelector('#EmailFrame', { timeout: 5000 });
		assert.equal(sockets.length, 2);
		await page.unrouteAll();
	});
});

describe('search', () => {
	const search = async query => {
		await page.goto(server.url);
		await page.waitForSelector('.EmailSnippet');
		await page.fill('#SearchBar input', query);
		await page.press('#SearchBar input', 'Enter');
		await page.waitForFunction(title => document.title === title, `Gmvault: "${query}"`);
	};

	for (const [query, subject] of [
		['invoice #0x2A', 'Invoice #0x2A'],
		['99.9% full', 'Your mailbox is 99.9% full'],
		['/dev/md0', 'DegradedArray event on /dev/md0:nas'],
	]) {
		test(`finds ${query}, also after a reload`, async () => {
			await search(query);
			const result = page.locator('.EmailSnippet .subject', { hasText: subject }).first();
			await result.waitFor();
			await page.reload();
			await result.waitFor();
			assert.equal(await page.inputValue('#SearchBar input'), query);
			assert.equal(await page.title(), `Gmvault: "${query}"`);
		});
	}
});

describe('emails whose files are missing', () => {
	let missingServer, root;
	before(async () => {
		root = mkdtempSync(join(tmpdir(), 'gmvault-webreader-'));
		cpSync(MAILBOX, root, { recursive: true });
		missingServer = await startServer({ MAIL_ROOT: root });
	});
	after(async () => {
		await missingServer.stop();
		rmSync(root, { recursive: true });
	});

	test('show the preview until the file is back', async () => {
		const path = emailPath('Billeder fra the sommerhus');
		renameSync(join(root, path), join(root, 'moved'));

		await page.goto(`${missingServer.url}view/${path}`);
		assert.match(await page.locator('#missing').textContent(), /The mail file is missing/);
		assert.equal(await page.title(), 'Billeder fra the sommerhus');
		assert.match(await page.locator('#senders').textContent(), /nisserne@nisseloft\.example/);
		assert.notEqual((await frame().locator('pre').textContent()).trim(), '');
		assert.equal(await page.locator('#attachments li').count(), 3);
		assert.equal(await page.locator('#attachments a').count(), 0);

		renameSync(join(root, 'moved'), join(root, path));
		await page.reload();
		await page.waitForSelector('#attachments a');
		assert.equal(await page.locator('#missing').count(), 0);
	});
});

describe('paging', () => {
	let pagingServer, root;
	before(async () => {
		root = mailbox(Array.from({ length: 200 }, (_, i) => `<p>Number ${i + 1}${i < 150 ? ' findme/x' : ''}</p>`));
		pagingServer = await startServer({ MAIL_ROOT: root });
	});
	after(async () => {
		await pagingServer.stop();
		rmSync(root, { recursive: true });
	});

	const counter = text => page.waitForFunction(text =>
		document.querySelector('#actionBar span')?.textContent.replace(/\s+/g, ' ') === text, text, { timeout: 5000 });
	const previous = () => page.locator('#actionBar button').first();
	const next = () => page.locator('#actionBar button').last();

	test('pages through the inbox', async () => {
		await page.goto(pagingServer.url);
		await counter('1–100 of 200');
		assert.ok(await previous().isDisabled());
		await next().click();
		await counter('101–200 of 200');
		assert.ok(await next().isDisabled());
	});

	test('pages through search results, also after a reload', async () => {
		await page.goto(pagingServer.url);
		await page.fill('#SearchBar input', 'findme/x');
		await page.press('#SearchBar input', 'Enter');
		await counter('1–100 of 150');
		await next().click();
		await counter('101–150 of 150');
		assert.equal(await page.locator('.EmailSnippet').count(), 50);
		assert.ok(await next().isDisabled());

		await page.reload();
		await counter('101–150 of 150');
		assert.equal(await page.inputValue('#SearchBar input'), 'findme/x');
		await previous().click();
		await counter('1–100 of 150');

		await page.click('header a');
		await counter('1–100 of 200');
	});

	const waitForEmail = async n => {
		await page.waitForURL(url => url.pathname === `/view/2026-01/${n}.eml.gz`);
		await page.frameLocator('#EmailFrame').getByText(new RegExp(`Number ${n}\\b`)).waitFor({ timeout: 5000 });
	};
	const enabled = title => page.waitForSelector(`button[title="${title}"]:enabled`, { timeout: 5000 });
	const disabled = title => page.waitForSelector(`button[title="${title}"]:disabled`, { timeout: 5000 });

	// The emails sort by file name as text, so the oldest are 1, 10, 100, 101 and so on.
	test('goes to newer and older emails in the inbox', async () => {
		await page.goto(`${pagingServer.url}view/2026-01/10.eml.gz`);
		await waitForEmail(10);
		await (await enabled('Older')).click();
		await waitForEmail(1);
		await enabled('Newer');
		await disabled('Older');
		await page.goBack();
		await waitForEmail(10);

		await (await enabled('Newer')).click();
		await waitForEmail(100);
		await enabled('Newer');
		await page.click('#back');
		await counter('101–200 of 200');
	});

	test('goes to newer and older emails in a search', async () => {
		await page.goto(`${pagingServer.url}search/findme%2Fx`);
		await counter('1–100 of 150');
		await page.locator('.EmailSnippet a').last().click();
		await page.waitForSelector('#EmailFrame');
		await (await enabled('Older')).click();
		await page.waitForFunction(() => history.state?.state?.isNeighbour);
		await enabled('Older');
		assert.ok(page.url().endsWith('#findme%2Fx'));
		await page.click('#back');
		await counter('101–150 of 150');

		// 151 and up don't match the search.
		await page.goto(`${pagingServer.url}view/2026-01/150.eml.gz#findme%2Fx`);
		await (await enabled('Newer')).click();
		await waitForEmail(16);
		await page.goto(`${pagingServer.url}view/2026-01/150.eml.gz`);
		await (await enabled('Newer')).click();
		await waitForEmail(151);
	});
});

describe('search highlights', () => {
	const highlighted = target => target.evaluate(() =>
		[...CSS.highlights.get('search') || []].map(range => range.toString().replace(/\s+/g, ' ')));
	const emailFrame = async () => (await page.waitForSelector('#EmailFrame')).contentFrame();
	const waitForHighlight = async (target, expected) => {
		let actual;
		for (let i = 0; i < 40; i++) {
			actual = await highlighted(target);
			if (JSON.stringify(actual) === JSON.stringify(expected)) {
				return;
			}
			await page.waitForTimeout(50);
		}
		assert.deepEqual(actual, expected);
	};

	let htmlServer, root;
	before(async () => {
		root = mailbox(['<style>.findme {}</style><p>Fak<b>tura</b>nummer 42,<br>be&shy;taling\naf faktura</p>'
			+ '<table><tr><td>fak</td><td>tura</td></tr></table>']);
		htmlServer = await startServer({ MAIL_ROOT: root });
	});
	after(async () => {
		await htmlServer.stop();
		rmSync(root, { recursive: true });
	});

	test('shows matches in the list and the opened email, until the fragment is removed', async () => {
		await page.goto(`${server.url}search/STATEMENT%20harbour`);
		await page.waitForSelector('.EmailSnippet');
		const inList = await highlighted(page);
		assert.ok(inList.includes('statement') && inList.includes('Harbour'), inList.join());

		await page.locator('.EmailSnippet a', { hasText: 'February' }).click();
		const frame = await emailFrame();
		assert.ok(page.url().endsWith('#STATEMENT%20harbour'));
		const inHeader = await highlighted(page);
		assert.ok(inHeader.includes('statement') && inHeader.includes('Harbour'), inHeader.join());
		assert.ok((await highlighted(frame)).includes('statement'));

		await page.evaluate(() => location.hash = '');
		await waitForHighlight(page, []);
		await waitForHighlight(frame, []);
	});

	test('clears when leaving the search', async () => {
		await page.goto(`${server.url}search/statement`);
		await page.waitForSelector('.EmailSnippet');
		await page.click('header a');
		await waitForHighlight(page, []);
		assert.ok(!(await page.locator('.EmailSnippet a').first().getAttribute('href')).includes('#'));
	});

	test('matches across inline elements and line breaks, but not table cells', async () => {
		const open = async query => {
			await page.goto('about:blank');
			await page.goto(`${htmlServer.url}view/2026-01/1.eml.gz#${encodeURIComponent(query)}`);
			return emailFrame();
		};
		await waitForHighlight(await open('faktura'), ['Faktura', 'faktura']);
		await waitForHighlight(await open('"42, betaling af"'), ['42,be\u00ADtaling af']);
		await waitForHighlight(await open('.* ( findme'), []);
	});
});

describe('page titles', () => {
	test('names the inbox, searches and emails', async () => {
		await page.goto(server.url);
		await page.waitForSelector('.EmailSnippet');
		assert.equal(await page.title(), 'Gmvault: Inbox');

		await page.goto(`${server.url}search/statement`);
		await page.waitForSelector('.EmailSnippet');
		assert.equal(await page.title(), 'Gmvault: "statement"');

		await openEmail('Invoice #0x2A');
		assert.equal(await page.title(), 'Invoice #0x2A');
	});
});
