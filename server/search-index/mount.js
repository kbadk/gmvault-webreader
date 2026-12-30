const { statSync } = require('fs');

/** Whether `dir` is on another file system than `root`, as mounted volumes in a container are. */
module.exports = function isMounted(dir, root = '/') {
	return statSync(dir).dev !== statSync(root).dev;
};
