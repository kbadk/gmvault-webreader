const assert = require('node:assert/strict');
const { cpSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } = require('fs');
const { tmpdir } = require('os');
const { join } = require('path');
const { after, before, beforeEach, describe, test } = require('node:test');
const { gzipSync } = require('zlib');

const database = require('../server/search-index/database');
const { createState, updateIndex } = require('../server/search-index/update');
const { searchFields } = require('../server/search-index/search-text');
const { MAILBOX } = require('./helpers/server');

const temporaryDir = () => mkdtempSync(join(tmpdir(), 'gmvault-webreader-'));

describe('search text', () => {
	const fieldsOf = email => searchFields({ attachments: [], ...email });
	const textOf = email => fieldsOf(email).text;

	test('leaves out markup, link targets, images, styles and scripts', () => {
		assert.equal(textOf({
			html: '<title>Title</title><style>p { color: red }</style><script>evil()</script>'
				+ '<p>See <a href="https://example.com/track">the <b>off</b>er</a><img src="cid:1" alt="Logo"></p>',
		}), 'See the offer  ');
	});

	test('collects the unique host names of web links', () => {
		assert.equal(fieldsOf({
			html: '<a href="https://WWW.Example.com/a?b=c.d">One</a><a href="http://www.example.com:81/">Two</a>'
				+ '<a href="https://xn--bl-zia.example/&amp;x"><img src="https://images.example/1.png"></a>'
				+ '<a href="mailto:a@mail.example">Mail</a><a href="#top">Top</a><a href="http://">Bad</a><a>None</a>',
		}).links, 'www.example.com  blå.example  ');
	});

	test('keeps table cells apart', () => {
		assert.equal(textOf({ html: '<table><tr><td>Total</td><td>42 kr</td></tr></table>' }), 'Total 42 kr  ');
	});

	test('uses the plain text when the HTML has no text', () => {
		assert.equal(textOf({ html: '<img src="cid:1">', text: 'Plain' }), 'Plain  ');
	});

	test('removes invisible characters', () => {
		assert.equal(textOf({ text: 'fak\u00ADtura\u200B\u00A0\n nr' }), 'faktura nr  ');
	});
});

describe('search', () => {
	let dir, db;
	const email = (path, text, html) =>
		({ path, preview: { subject: path, attachments: [] }, ...searchFields({ text, html, attachments: [] }) });
	const find = (query, limit = 10) => database.search(db, query, limit).emails.map(({ path }) => path);

	before(() => {
		dir = temporaryDir();
		db = database.openDatabase(dir);
		database.add(db, [
			email('1', 'Fakturanummer 42 fra Ærøskøbing'),
			email('2', 'Betaling af faktura i år'),
			email('3', 'She said "hello" AND left'),
			email('4', '', '<p>Follow us</p><a href="https://www.facebook.com/page"><img src="f.png"></a>'),
			email('5', 'Your facebook.com password'),
		]);
	});
	after(() => {
		db.close();
		rmSync(dir, { recursive: true });
	});

	test('matches any part of a word, newest first', () => {
		assert.deepEqual(find('ktu'), ['2', '1']);
		assert.deepEqual(find('nummer'), ['1']);
		assert.deepEqual(find('ktu', 1), ['2']);
	});

	test('pages through the matches', () => {
		const paths = offset => database.search(db, 'ktu', 1, offset).emails.map(({ path }) => path);
		assert.deepEqual([paths(0), paths(1), paths(2)], [['2'], ['1'], []]);
		assert.equal(database.search(db, 'ktu', 1, 2).total, 2);
	});

	test('counts all matches, also those past the limit', () => {
		assert.equal(database.search(db, 'ktu', 1).total, 2);
		assert.equal(database.search(db, 'ktu', 10).total, 2);
		assert.equal(database.search(db, 'zq', 10).total, 0);
	});

	test('ignores case, also outside ASCII', () => assert.deepEqual(find('ærØSK'), ['1']));

	test('matches decomposed characters', () => assert.deepEqual(find('i a\u030Ar'), ['2']));

	test('requires all words, in any order', () => {
		assert.deepEqual(find('faktura betaling'), ['2']);
		assert.deepEqual(find('faktura hello'), []);
	});

	test('matches quoted phrases', () => {
		assert.deepEqual(find('"betaling af"'), ['2']);
		assert.deepEqual(find('"af betaling"'), []);
	});

	test('matches words shorter than three characters, also at the end of a text', () => {
		assert.deepEqual(find('42'), ['1']);
		assert.deepEqual(find('ÅR'), ['2']);
		assert.deepEqual(find('faktura 42'), ['1']);
		assert.deepEqual(find('zq'), []);
	});

	test('matches link host names only for words with a dot', () => {
		assert.deepEqual(find('facebook'), ['5']);
		assert.deepEqual(find('facebook.com'), ['5', '4']);
		assert.deepEqual(find('follow facebook.com'), ['4']);
	});

	test('finds the neighbours of an email, in all emails or in a search', () => {
		const neighbours = (path, query) => ({ ...database.neighbours(db, path, query) });
		assert.deepEqual(neighbours('3'), { newer: '4', older: '2', position: 2 });
		assert.deepEqual(neighbours('5'), { newer: null, older: '4', position: 0 });
		assert.deepEqual(neighbours('1'), { newer: '2', older: null, position: 4 });
		assert.deepEqual(neighbours('2', 'faktura'), { newer: null, older: '1', position: 0 });
		assert.deepEqual(neighbours('1', 'faktura'), { newer: '2', older: null, position: 1 });
		assert.deepEqual(neighbours('1', 'zq'), { newer: null, older: null, position: 0 });
	});

	test('treats FTS5 syntax as text', () => {
		assert.deepEqual(find('AND'), ['3']);
		for (const query of ['', ' ', '"', '""', '*', 'NOT', 'a:b', '(', 'NEAR(', '-x', '\'; DROP TABLE email']) {
			assert.ok(Array.isArray(find(query)), query);
		}
	});
});

describe('index update', () => {
	let root, mailRoot, db, state, attempts;
	/** Update the index, and set `attempts` to the number of emails it tried to add. */
	const update = async () => {
		attempts = 0;
		await updateIndex(db, mailRoot, state, ({ total }) => attempts = total);
	};
	const find = query => database.search(db, query, 10).emails.map(({ subject }) => subject);

	beforeEach(async () => {
		root = temporaryDir();
		mailRoot = join(root, 'db');
		cpSync(MAILBOX, mailRoot, { recursive: true });
		db = database.openDatabase(join(root, 'index'));
		state = createState();
		await update();
	});

	const cleanup = () => {
		db.close();
		rmSync(root, { recursive: true });
	};

	test('adds new emails, and retries broken ones only when they change', async t => {
		t.after(cleanup);
		assert.equal(database.count(db), 18);
		const path = join(mailRoot, '2026-03', '1999999999999999999.eml.gz');
		const content = gzipSync('From: a@example.com\r\nSubject: Nyt\r\n\r\nPrutmaskine\r\n');

		writeFileSync(path, content.subarray(0, 30));
		await update();
		assert.equal(database.count(db), 18);
		assert.equal(attempts, 1);
		await update();
		assert.equal(attempts, 0);

		writeFileSync(path, content);
		await update();
		assert.equal(database.count(db), 19);
		assert.deepEqual(find('utmask'), ['Nyt']);
		assert.equal(database.browse(db, 1, 0)[0].subject, 'Nyt');
	});

	test('retries emails that couldn\'t be read from disk', async t => {
		t.after(cleanup);
		// Reading a directory fails with EISDIR.
		mkdirSync(join(mailRoot, '2026-03', '1.eml.gz'));
		await update();
		await update();
		assert.equal(attempts, 1);
	});

	test('keeps emails whose files are missing', async t => {
		t.after(cleanup);
		rmSync(join(mailRoot, '2026-03'), { recursive: true });
		await update();
		assert.equal(find('statement').length, 2);
		assert.equal(state.missing.size, 6);
	});

	test('keeps previews of missing emails when the index is rebuilt', async t => {
		t.after(cleanup);
		const rebuild = async () => {
			db.exec('PRAGMA user_version = 999');
			db.close();
			db = database.openDatabase(join(root, 'index'));
			state = createState();
			await update();
		};
		renameSync(join(mailRoot, '2026-03'), join(root, '2026-03'));
		await update();

		// Twice, as the second rebuild starts from restored previews.
		for (let i = 0; i < 2; i++) {
			await rebuild();
			assert.equal(database.count(db), 18);
			assert.equal(attempts, 12);
			assert.deepEqual(find('sommerhus-solnedgang.png'), ['Billeder fra the sommerhus']);
			assert.ok(find('nisseloft.example').includes('Billeder fra the sommerhus'));
		}

		// Indexed from the files again once they're back.
		renameSync(join(root, '2026-03'), join(mailRoot, '2026-03'));
		await update();
		assert.equal(attempts, 6);
		assert.equal(database.count(db), 18);
		assert.equal(state.missing.size, 0);
	});

	test('keeps the index when the mailbox is empty', async t => {
		t.after(cleanup);
		renameSync(mailRoot, `${mailRoot}-moved`);
		mkdirSync(mailRoot);
		await update();
		assert.equal(database.count(db), 18);
	});

	test('finds text in base64 and quoted-printable bodies', async t => {
		t.after(cleanup);
		for (const [encoding, body] of [
			['base64', Buffer.from('Blåbærgrød').toString('base64')],
			['quoted-printable', 'Bl=C3=A5b=C3=A6rgr=\r\n=C3=B8d'],
		]) {
			writeFileSync(join(mailRoot, '2026-03', `${encoding.length}.eml.gz`), gzipSync(
				`Subject: ${encoding}\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n`
				+ `Content-Transfer-Encoding: ${encoding}\r\n\r\n${body}\r\n`));
		}
		await update();
		assert.deepEqual(find('blåbærgrød').sort(), ['base64', 'quoted-printable']);
	});
});
