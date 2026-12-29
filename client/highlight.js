import { INVISIBLE, searchTerms } from '../shared/search-terms';

// Name of the highlight, for `::highlight()` in CSS.
const NAME = 'search';

// Elements whose text is separate from the text around them, so a match can't start outside and end inside them.
const BLOCKS = new Set([
	'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'BR', 'CENTER', 'DD', 'DIV', 'DL', 'DT', 'FIELDSET', 'FOOTER', 'FORM',
	'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION', 'TABLE',
	'TBODY', 'TD', 'TFOOT', 'TH', 'THEAD', 'TR', 'UL',
]);
const HIDDEN = new Set(['NOSCRIPT', 'SCRIPT', 'STYLE', 'TEMPLATE', 'TITLE']);

const termPattern = term => Array.from(term)
	.map(char => char === ' ' ? '\\s+' : char.replace(/[\\^$.*+?()[\]{}|/]/, '\\$&'))
	.join(`${INVISIBLE}*`);

/** The text in `root`, with a line break between blocks, and the text nodes with their positions in it. */
function collectText(root) {
	const nodes = [];
	let text = '';
	const visit = (parent) => {
		for (const node of parent.childNodes) {
			if (node.nodeType === Node.TEXT_NODE) {
				nodes.push({ node, start: text.length });
				text += node.data;
			} else if (node.nodeType === Node.ELEMENT_NODE && !HIDDEN.has(node.tagName)) {
				const separator = BLOCKS.has(node.tagName) ? '\n' : '';
				text += separator;
				visit(node);
				text += separator;
			}
		}
	};
	visit(root);
	return { text, nodes };
}

function findRanges(root, terms) {
	const { text, nodes } = collectText(root);

	/** The last text node that starts at or before `position`. */
	const nodeAt = (position) => {
		let low = 0;
		let high = nodes.length - 1;
		while (low < high) {
			const middle = Math.ceil((low + high) / 2);
			if (nodes[middle].start <= position) low = middle;
			else high = middle - 1;
		}
		return nodes[low];
	};

	return terms.flatMap(term => [...text.matchAll(new RegExp(termPattern(term), 'giu'))].map(match => {
		const last = match.index + match[0].length - 1;
		const startNode = nodeAt(match.index);
		const endNode = nodeAt(last);
		const range = root.ownerDocument.createRange();
		range.setStart(startNode.node, match.index - startNode.start);
		range.setEnd(endNode.node, last - endNode.start + 1);
		return range;
	}));
}

/**
 * Highlight what a search query matches in `root`. This replaces earlier highlights in the same document. The browser
 * draws the highlight over the page, so the elements aren't changed. Without a query, or in browsers without support,
 * nothing is highlighted.
 */
export default function highlight(root, query) {
	const { CSS, Highlight } = root.ownerDocument.defaultView;
	if (!CSS.highlights) {
		return;
	}
	const matches = new Highlight();
	if (query) {
		findRanges(root, searchTerms(query)).forEach(range => matches.add(range));
	}
	CSS.highlights.set(NAME, matches);
}
