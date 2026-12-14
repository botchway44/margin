// "Pin Selected Words" in the browser's right-click menu (docs/plans/pins.md, addendum "pin from the Browser"). What leaves the page is ONLY the words the
// person selected, the page's address and its title: nothing else of the page. The words come from the right-click's own selection text (reported by the
// browser process, not by the page, so a page cannot change what it says), the address and title from the tab. A page is text from a stranger: the chat
// page labels the pin "seen on a web page" and the model reads it as data (utils/pins-block.ts). Only http(s) addresses are kept.
const MAX_WORDS = 4000;
const MAX_URL = 2000;
const MAX_TITLE = 300;

/** { text, url, title } for a selection on a page, or null when there is nothing to keep (no words, or no web address). One checker for pins and asks (ask.js). */
function pageWordsOf(selection, url, title) {
	const text = typeof selection === 'string' ? selection.trim().slice(0, MAX_WORDS) : '';
	const address = typeof url === 'string' ? url : '';

	if (!text || !/^https?:\/\/\S+$/.test(address) || address.length > MAX_URL) return null;

	return { text, title: typeof title === 'string' ? title.slice(0, MAX_TITLE) : '', url: address };
}

module.exports = { pageWordsOf, pinWordsOf: pageWordsOf };
