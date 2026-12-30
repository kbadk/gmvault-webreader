const assert = require('node:assert/strict');
const { test } = require('node:test');

const isMounted = require('../server/search-index/mount');

test('tells mounted directories from those on the same file system', { skip: process.platform !== 'linux' }, () => {
	assert.equal(isMounted('/proc'), true);
	assert.equal(isMounted(__dirname, __dirname), false);
});
