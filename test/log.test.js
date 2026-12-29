const assert = require('node:assert/strict');
const { test } = require('node:test');

const { timestamp } = require('../server/log');

test('timestamps have the date and 24-hour time', () => {
	assert.equal(timestamp(new Date(2026, 0, 2, 15, 4, 5)), '2026-01-02 15:04:05');
	assert.equal(timestamp(new Date(2026, 0, 2, 0, 4, 5)), '2026-01-02 00:04:05');
});
