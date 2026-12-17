/**
 * What the model is told about each browser tool: its name, one description, and its arguments. The tools themselves are in utils/browser-tool.ts.
 */
import { type BrowserToolName, TAB_HELP } from './browser-tool';
import { JsonSchemaType, ToolCallType } from '#lib/enums/index.ts';
import type { OpenAIToolDefinition } from '#lib/types/index.ts';

const tabProperty = { description: `${TAB_HELP} From browser_open or browser_tabs.`, type: JsonSchemaType.STRING };
const dialogProperty = { description: 'If the call makes the page open a dialog (alert, confirm, prompt, leave this page?): "accept" answers OK; the default dismisses it', type: JsonSchemaType.STRING };
const refProperty = { description: 'The number of the element in the latest snapshot', type: JsonSchemaType.NUMBER };

function tool(name: BrowserToolName, description: string, properties: Record<string, object>, required: string[]): OpenAIToolDefinition {
	return {
		function: { description, name, parameters: { properties, required, type: JsonSchemaType.OBJECT } },
		type: ToolCallType.FUNCTION
	} as OpenAIToolDefinition;
}

export function buildBrowserToolDefinitions(): OpenAIToolDefinition[] {
	return [
		tool(
			'browser_open',
			'Open a web page in a new tab. where="background" (the default, use it unless told otherwise) is a hidden browser that is signed out: reading, looking things up, forms, scraping, anything nobody needs to watch, and all work the person did not ask to see. where="app" is the person\'s own signed-in browser in the desktop app: use it ONLY when they ask to see or use their browser, or when a page needs their login, CAPTCHA or payment AND they agreed. If the result says a page needs a login, tell the person and ask before using where="app". If they mean a page they already have open, call browser_tabs and use that app-N tab. If the person says they opened or logged in to something (an email, a site), do NOT say you cannot see it: call browser_tabs first, then browser_snapshot the app-N tab; you can also click and type there on their behalf. Public websites open; localhost and the local network open only when the person allows it in Settings > Tools > This is my own Mac (the ports Margin itself uses never do). Downloads work in the app browser: a link, an export button or an address that is a file is saved in this chat\'s work/downloads folder, and the result says what was saved and how to read it. Nothing downloaded is ever opened or run. To put a page you opened (or any app-N tab) in front of the person in the side panel, call browser_show. Then read the page with browser_snapshot.',
			{
				url: { description: 'The address, e.g. https://example.com', type: JsonSchemaType.STRING },
				where: { description: '"background" (default, signed out) or "app" (the person\'s signed-in browser: only when they asked or agreed)', type: JsonSchemaType.STRING }
			},
			['url']
		),
		tool(
			'browser_snapshot',
			'Read a tab: its title, address, the visible text, and a numbered list of everything you can click or type into. Use the numbers as ref in browser_click, browser_type and browser_select. Take a new snapshot after every page change: the numbers are renewed each time. Prefer this to a screenshot: it is cheaper and exact.',
			{ tab: tabProperty },
			['tab']
		),
		tool(
			'browser_screenshot',
			'See a tab as an image (layout, pictures, charts, anything the text list misses). The image is shown to you in the result.',
			{ full_page: { description: 'Capture the whole page, not just the window (background browser only)', type: JsonSchemaType.BOOLEAN }, tab: tabProperty },
			['tab']
		),
		tool(
			'browser_click',
			'Click an element from the latest snapshot (links, buttons, checkboxes, radio buttons, menus). double=true double-clicks; button="right" right-clicks (the page\'s own menu). Instead of ref you can give x and y, a point on a screenshot, for things the snapshot cannot list. If the click makes the page open a dialog (alert, confirm, prompt) it is dismissed for you and its words are told to you; dialog="accept" answers OK instead.',
			{
				button: { description: '"left" (default) or "right"', type: JsonSchemaType.STRING },
				dialog: dialogProperty,
				double: { description: 'Double-click', type: JsonSchemaType.BOOLEAN },
				ref: refProperty,
				tab: tabProperty,
				x: { description: 'With y, instead of ref: the point to click, in page pixels from the top left of the window', type: JsonSchemaType.NUMBER },
				y: { description: 'See x', type: JsonSchemaType.NUMBER }
			},
			['tab']
		),
		tool('browser_hover', 'Move the pointer over an element from the latest snapshot without clicking (menus and tooltips that open on hover). Works on the tab in front of the person only: call browser_show first. Take a snapshot afterwards to see what appeared.', { ref: refProperty, tab: tabProperty }, ['tab', 'ref']),
		tool(
			'browser_type',
			'Type into a text field from the latest snapshot. It replaces what is there. Set submit=true to press Enter afterwards (search boxes, one-field forms). Never type a password or a secret that the person did not give you in this chat.',
			{
				ref: refProperty,
				submit: { description: 'Press Enter after typing', type: JsonSchemaType.BOOLEAN },
				tab: tabProperty,
				text: { description: 'What to type', type: JsonSchemaType.STRING }
			},
			['tab', 'ref', 'text']
		),
		tool(
			'browser_select',
			'Choose an option in a dropdown (a select) from the latest snapshot, by its visible text or its value.',
			{ option: { description: 'The option text or value', type: JsonSchemaType.STRING }, ref: refProperty, tab: tabProperty },
			['tab', 'ref', 'option']
		),
		tool(
			'browser_press',
			'Press a key in a tab: Enter, Tab, Escape, ArrowDown, Backspace, F5, ... or a combination: Shift with any key (Shift+Tab), Control or Meta with A, Z, Y, Shift+Z, the arrows, Home, End, Backspace, Delete or Enter, Alt with the arrows. Every other combination is refused (copy, cut, paste, quit, close, new tab, reload and the other commands of the app or the Mac).',
			{ dialog: dialogProperty, key: { description: 'The key name or combination', type: JsonSchemaType.STRING }, tab: tabProperty },
			['tab', 'key']
		),
		tool(
			'browser_scroll',
			'Scroll a tab: by about one screen (default), by amount pixels, to="top" or to="bottom", or to an element (ref from the latest snapshot). The answer says where the page is now.',
			{
				amount: { description: 'Pixels to scroll (default about one screen)', type: JsonSchemaType.NUMBER },
				direction: { description: '"down" (default) or "up"', type: JsonSchemaType.STRING },
				ref: { description: 'Scroll this element into view instead', type: JsonSchemaType.NUMBER },
				tab: tabProperty,
				to: { description: '"top" or "bottom" of the page', type: JsonSchemaType.STRING }
			},
			['tab']
		),
		tool('browser_back', 'Go back one page in a tab.', { dialog: dialogProperty, tab: tabProperty }, ['tab']),
		tool('browser_forward', 'Go forward one page in a tab (after browser_back).', { dialog: dialogProperty, tab: tabProperty }, ['tab']),
		tool('browser_reload', 'Reload the page in a tab.', { dialog: dialogProperty, tab: tabProperty }, ['tab']),
		tool(
			'browser_go',
			'Load an address in a tab you already have (instead of opening a new one). In the app browser the person is asked about the site you go to. Public websites open, and local addresses only when the person allows it in Settings > Tools > This is my own Mac. A page that asks "Leave this page?" (unsaved work) is never left: the address stays and the answer says so.',
			{ tab: tabProperty, url: { description: 'The address, e.g. https://example.com', type: JsonSchemaType.STRING } },
			['tab', 'url']
		),
		tool(
			'browser_show',
			'Put one of the person\'s app tabs (app-N) in front, in the side panel of the desktop app, so they see it. Use it after browser_open with where="app", for a tab a page opened, or when the person asks to see a page. It does not read the page.',
			{ tab: tabProperty },
			['tab']
		),
		tool(
			'browser_wait',
			'Wait (at most 15 seconds) for a page to finish loading, for some text to appear, or for an element to appear. Use it after a click that loads something slowly, instead of guessing. The answer says if it showed up; then take a new snapshot.',
			{
				for: { description: '"load" (default), "text" or "ref"', type: JsonSchemaType.STRING },
				ms: { description: 'How long to wait at most, in milliseconds (default 5000, at most 15000)', type: JsonSchemaType.NUMBER },
				ref: { description: 'With for="ref": the number of the element to wait for', type: JsonSchemaType.NUMBER },
				tab: tabProperty,
				text: { description: 'With for="text": the words to wait for', type: JsonSchemaType.STRING }
			},
			['tab']
		),
		tool(
			'browser_find',
			'Find words on the page, even far down it or beyond the first elements a snapshot lists. It scrolls the first match into view and lists the matching elements with numbers you can use as ref.',
			{ tab: tabProperty, text: { description: 'The words to look for', type: JsonSchemaType.STRING } },
			['tab', 'text']
		),
		tool(
			'browser_upload',
			'Attach a file to a file box (an "input:file" in the snapshot) in the app browser. The file must be inside this chat\'s work folder (give its path there, e.g. report.pdf or downloads/data.csv); no other file on the computer can be sent. The person is asked first unless they allowed everything in the signed-in browser, and the card names the file and the site. You may need to press the page\'s own button afterwards.',
			{ file: { description: 'The file, a path inside this chat\'s work folder', type: JsonSchemaType.STRING }, ref: refProperty, tab: tabProperty },
			['tab', 'ref', 'file']
		),
		tool(
			'browser_eval',
			'Run JavaScript in the page and read the result (inspect the DOM, computed styles, a value the text list hides). It must be an expression or a self-contained function call, e.g. document.title or getComputedStyle(document.body).color. Read only: do not use it to submit forms or change the page.',
			{ js: { description: 'The JavaScript to evaluate', type: JsonSchemaType.STRING }, tab: tabProperty },
			['tab', 'js']
		),
		tool('browser_tabs', 'List the open tabs of both browsers, including the pages the person has open themselves in the app browser (app-N); the one in front of the person is marked (shown). Call this first whenever the person says they opened or logged in to something.', {}, []),
		tool('browser_close', 'Close a tab you no longer need.', { tab: tabProperty }, ['tab'])
	];
}
