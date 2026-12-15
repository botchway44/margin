// What the ask overlay's views may say to the app, and what the chat page may tell them to show (no Electron here, so every rule is tested alone: test/ask-overlay-ipc.test.js).
// The overlay views are Margin's own pages (contextIsolation, sandbox, no node), but they sit next to a stranger's page, so nothing they send is trusted as it comes: a channel is on a short list,
// a name is one of a few, a number is finite and in range, a text is a string of at most 1,000 characters, an id is a short string that must equal the one the app holds. Anything else is null.
const TOOLS = ['select', 'area', 'draw', 'shape', 'text', 'trash', 'add', 'close', 'collapse', 'expand'];
const MAX_COMMENT = 1000;
const MAX_ID = 64;
const COLOURS = 6;
const LIMIT = 100000; // a coordinate beyond this is nonsense, whatever the screen

const finite = (n) => typeof n === 'number' && Number.isFinite(n);
const within = (n, lo, hi) => finite(n) && n >= lo && n <= hi;
const idOf = (v) => (typeof v === 'string' && v.length > 0 && v.length <= MAX_ID ? v : null);
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

/** One thing a toolbar or comment view said: { channel, ... } normalised, or null when it is not allowed. */
function readSend(channel, payload) {
	const p = obj(payload);

	switch (channel) {
		case 'ask-toolbar:tool':
			return typeof p.name === 'string' && TOOLS.includes(p.name) ? { channel, name: p.name } : null;
		case 'ask-toolbar:colour':
			return Number.isInteger(p.i) && p.i >= 0 && p.i < COLOURS ? { channel, i: p.i } : null;
		case 'ask-toolbar:size':
			return [p.w, p.h, p.tx, p.ty, p.tw, p.th].every((v) => within(v, 0, 5000)) ? { channel, w: p.w, h: p.h, tx: p.tx, ty: p.ty, tw: p.tw, th: p.th } : null;
		case 'ask-toolbar:drag-start':
		case 'ask-toolbar:drag-cancel':
		case 'ask-toolbar:reset':
			return { channel };
		case 'ask-toolbar:drag-end':
			return within(p.x, -LIMIT, LIMIT) && within(p.y, -LIMIT, LIMIT) ? { channel, x: p.x, y: p.y } : null;
		case 'ask-toolbar:nudge':
			return Number.isInteger(p.dx) && Number.isInteger(p.dy) && Math.abs(p.dx) <= 40 && Math.abs(p.dy) <= 40 ? { channel, dx: p.dx, dy: p.dy } : null;
		case 'ask-overlay:submit':
			return idOf(p.id) && typeof p.text === 'string' && p.text.length <= MAX_COMMENT ? { channel, id: p.id, text: p.text } : null;
		case 'ask-overlay:cancel':
			return idOf(p.id) ? { channel, id: p.id } : null;
		case 'ask-overlay:size':
			return within(p.w, 1, 2000) && within(p.h, 1, 2000) ? { channel, w: p.w, h: p.h } : null;
		default:
			return null;
	}
}

const clip = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const hex = (v) => typeof v === 'string' && /^#[0-9a-f]{3,8}$/i.test(v);

/** What the chat page asks the overlay to show, as plain data ({ toolbar, comment }); anything off the list is dropped, never passed on. */
function readState(raw) {
	const r = obj(raw);
	const t = obj(r.toolbar);
	const c = r.comment && typeof r.comment === 'object' ? obj(r.comment) : null;
	const palette = Array.isArray(t.palette) ? t.palette.filter(hex).slice(0, COLOURS) : [];
	const comment = c && idOf(c.id) ? { id: c.id, label: clip(c.label, 40), mode: c.mode === 'editing' ? 'editing' : 'pending', n: Number.isInteger(c.n) && c.n >= 0 && c.n < 1000 ? c.n : 0, preview: clip(c.preview, 200), value: clip(c.value, MAX_COMMENT) } : null;

	return {
		comment,
		toolbar: {
			colour: Number.isInteger(t.colour) && t.colour >= 0 && t.colour < COLOURS ? t.colour : 0,
			hint: clip(t.hint, 200),
			on: t.on === true,
			palette,
			pending: t.pending === true,
			picking: t.picking === true,
			ready: t.ready === true,
			tab: Number.isInteger(t.tab) && t.tab >= 0 ? t.tab : null,
			tool: typeof t.tool === 'string' && ['select', 'area', 'draw', 'shape', 'text'].includes(t.tool) ? t.tool : 'select'
		}
	};
}

/** The drag's own bookkeeping: an end without a start is nothing, a second start while one runs is nothing. */
function createDrag() {
	let on = false;

	return {
		active: () => on,
		start: () => (on ? false : (on = true)),
		end: () => (on ? !(on = false) : false)
	};
}

module.exports = { COLOURS, MAX_COMMENT, MAX_ID, TOOLS, createDrag, readSend, readState };
