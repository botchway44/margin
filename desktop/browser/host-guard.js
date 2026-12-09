'use strict';
// The site a person approved for a signed-in browser call, checked by the browser itself at the moment the call runs. The card in the chat names
// one site, but a page can redirect, or change its own address a moment later: a call approved for one site must never act on or read another.
// Pure (no Electron). `expect` is the host the chat sent (a string, '' for "no readable site"), or undefined for a call that carries none
// (a scheduled job: its approval was signed over its whole access, not a site).

/** The host of an address with a leading "www." removed, or '' when it has none (about:blank) or cannot be read. */
function siteOf(url) {
	try {
		return new URL(String(url)).hostname.replace(/^www\./i, '').toLowerCase();
	} catch {
		return '';
	}
}

const wanted = (expect) => String(expect).replace(/^www\./i, '').toLowerCase();

/** Is the page now on a site other than the approved one? Always false when the call carries no approved site. */
function movedAway(url, expect) {
	return typeof expect === 'string' && siteOf(url) !== wanted(expect);
}

/** What the model is told when it is: nothing was done or read, and how to get the new page asked about. */
function movedText(url, expect) {
	const now = siteOf(url);

	return `This tab is on ${now || 'another page'} now, not ${expect || 'the site the person approved'}. Nothing was done or read. To use the new page, call browser_open with where="app" for it, so the person is asked about it.`;
}

/** After an open: the page that loaded is on another site than the approved one (a redirect). The tab is closed by the caller and the text says why. */
function redirectedText(url, expect) {
	const now = siteOf(url);

	return `${expect} sent the browser to ${now || 'another page'}, which the person did not approve. The tab was closed and nothing was read. To use it, call browser_open with where="app" for ${now || 'that page'}, so the person is asked.`;
}

module.exports = { movedAway, movedText, redirectedText, siteOf };
