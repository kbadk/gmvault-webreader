/** The local date and time as `2026-12-29 14:05:09`. */
function timestamp(date = new Date()) {
	// Sweden's date format is the ISO 8601 one.
	return date.toLocaleString('sv-SE');
}

// `console`, with a timestamp first on each line.
module.exports = {
	timestamp,
	info: (...args) => console.log(timestamp(), ...args),
	warn: (...args) => console.warn(timestamp(), ...args),
	error: (...args) => console.error(timestamp(), ...args),
};
