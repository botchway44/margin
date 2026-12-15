// The overlay page's own rules, with no DOM, so they are tested alone (test/ask-overlay-core.test.js): which step of the toolbar fits a width, which way a menu opens, what a key does on the grip,
// and what Escape does in the comment box. The page (ask-overlay.js) loads this file with a plain <script>; the tests `require` it.
const STEP = 8; // an arrow key moves the toolbar this many CSS px, Shift+arrow this many times five
const BIG = 40;

/** The toolbar's step for the room it has (CSS px): full (Add to chat has its words), small (Add to chat is an icon), tiny (the text and rectangle tools fold into the ... menu). Touch widths have 44 px buttons. */
function tierFor(avail, touch) {
	if (!(avail > 0)) return 'full';
	const s = touch ? 44 : 36;
	const full = 8 * s + (touch ? 108 : 100) + 16 + 8 + 22;
	const small = 8 * s + 14 + 8 + 22;

	return avail >= full ? 'full' : avail >= small ? 'small' : 'tiny';
}

/** Which way a menu opens: up while there is room above the toolbar for it, else down while there is room below, else up (it scrolls). */
function menuSide(room, menuHeight) {
	if (room && room.above >= menuHeight) return 'up';
	if (room && room.below >= menuHeight) return 'down';

	return 'up';
}

/** A key on the focused grip: { dx, dy } to move, { reset: true } for Home, or null. */
function gripKey(key, shift) {
	const n = shift ? BIG : STEP;

	if (key === 'ArrowLeft') return { dx: -n, dy: 0 };
	if (key === 'ArrowRight') return { dx: n, dy: 0 };
	if (key === 'ArrowUp') return { dx: 0, dy: -n };
	if (key === 'ArrowDown') return { dx: 0, dy: n };
	if (key === 'Home') return { reset: true };

	return null;
}

/** Escape in the comment box: with words typed the first press clears them, with none it closes the box. */
function escapeStep(text) {
	return typeof text === 'string' && text.length > 0 ? 'clear' : 'close';
}

const api = { BIG, STEP, escapeStep, gripKey, menuSide, tierFor };

if (typeof module !== 'undefined' && module.exports) module.exports = api;
else globalThis.AskOverlayCore = api;
