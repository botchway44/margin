// The rules of computer control, as plain functions with no Electron in them, so they can be tested alone.
// What the model may do on the real Mac is decided here, in the main process, never only in the chat page.

// Apps the model may never operate, whatever the person has allowed. Only a code change lifts this.
const DENIED_BUNDLES = [
	'com.apple.systempreferences', 'com.apple.Terminal', 'com.googlecode.iterm2', 'com.apple.keychainaccess',
	'com.apple.ScriptEditor2', 'com.apple.Automator', 'com.apple.shortcuts', 'com.apple.ActivityMonitor',
	'com.apple.loginwindow', 'com.apple.SecurityAgent', 'com.apple.coreauthd', 'com.apple.Passwords',
	'com.github.Electron', 'app.margin.desktop', 'com.llamaui.computer', 'com.bitwarden.desktop', 'com.dashlane.dashlanephonefinal',
	'com.lastpass.lastpassmacdesktop', 'org.alacritty', 'dev.warp.Warp-Stable', 'com.mitchellh.ghostty',
	// editors with a terminal built in are a way around "no Terminal"
	'com.microsoft.VSCode', 'com.todesktop.230313mzl4w4u92', 'com.apple.dt.Xcode'
];
const DENIED_PREFIXES = ['com.1password', 'com.agilebits', 'com.jetbrains', 'com.google.android.studio'];

function appDenied(bundleId) {
	const id = String(bundleId || '');

	return !id || DENIED_BUNDLES.includes(id) || DENIED_PREFIXES.some((p) => id.startsWith(p));
}

// A button that does something you cannot take back, or sends something to somebody.
const RISKY_TITLE = /\b(send|delete|remove|trash|erase|empty|save|replace|overwrite|buy|purchase|pay|submit|share|publish|post|sign|install|allow|grant|quit|log ?out|sign ?out|reset|format)\b/i;

function riskyElement(title) {
	return RISKY_TITLE.test(String(title || ''));
}

const MODIFIERS = { cmd: 'cmd', command: 'cmd', ctrl: 'ctrl', control: 'ctrl', alt: 'alt', option: 'alt', opt: 'alt', shift: 'shift', fn: 'fn' };
const KEY_ALIASES = { return: 'enter', esc: 'escape', del: 'delete', backspace: 'delete', ' ': 'space' };

/** "Cmd+Shift+4" -> { key: '4', mods: ['cmd','shift'] } (mods sorted), or null when it is not a key combination. */
function parseKeys(text) {
	const parts = String(text || '').split('+').map((p) => p.trim().toLowerCase()).filter(Boolean);

	if (parts.length === 0) return null;
	const mods = new Set();
	let key = null;

	for (const part of parts) {
		if (MODIFIERS[part]) mods.add(MODIFIERS[part]);
		else if (key === null) key = KEY_ALIASES[part] ?? part;
		else return null;
	}
	if (key === null) return null;

	return { key, mods: [...mods].sort() };
}

// Command/Control shortcuts that only edit or move around, and so need no question. Every OTHER Command or
// Control shortcut asks (send, quit, close, save, delete, print, screenshot... and the ones nobody has listed yet).
const SAFE_COMBOS = [
	['c', 'cmd'], ['v', 'cmd'], ['x', 'cmd'], ['a', 'cmd'], ['z', 'cmd'], ['z', 'cmd,shift'], ['f', 'cmd'], ['b', 'cmd'], ['i', 'cmd'], ['u', 'cmd'],
	['=', 'cmd'], ['-', 'cmd'], ['0', 'cmd'], ['left', 'cmd'], ['right', 'cmd'], ['up', 'cmd'], ['down', 'cmd'],
	['left', 'cmd,shift'], ['right', 'cmd,shift'], ['up', 'cmd,shift'], ['down', 'cmd,shift'], ['a', 'ctrl'], ['e', 'ctrl']
];

const DANGEROUS_COMBOS = [
	['q', 'cmd'], ['q', 'cmd,shift'], ['w', 'cmd'], ['w', 'alt,cmd'], ['s', 'cmd'], ['s', 'cmd,shift'], ['delete', 'cmd'], ['delete', 'cmd,shift'],
	['escape', 'alt,cmd'], ['space', 'cmd'], ['tab', 'cmd'], ['f', 'cmd,ctrl'], ['3', 'cmd,shift'], ['4', 'cmd,shift'], ['5', 'cmd,shift'],
	['p', 'cmd'], ['enter', 'cmd'], ['n', 'cmd,shift'], ['v', 'alt,cmd']
];

function dangerousKeys(parsed) {
	if (!parsed) return false;
	const mods = parsed.mods.join(',');

	if (DANGEROUS_COMBOS.some(([key, m]) => key === parsed.key && m === mods)) return true;
	// Return sends a message in Messages and Slack, confirms a dialog, runs a line: it asks too
	if (parsed.key === 'enter') return true;
	if (parsed.mods.includes('cmd') || parsed.mods.includes('ctrl')) return !SAFE_COMBOS.some(([key, m]) => key === parsed.key && m === mods);

	return false;
}

/** The typed text as the person will read it: line breaks and other invisible characters made visible. */
function showText(text) {
	return String(text)
		.replace(/\r\n|\r|\n/g, '⏎\n')
		.replace(/\t/g, '⇥')
		.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g, (c) => `‹U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}›`);
}

/**
 * Does this action need the person's yes first? Returns a short sentence to show them, or null.
 *   state.allowed: bundle ids the person has allowed (always, or for this run)
 */
function approvalReason(action, args, state) {
	const app = args.appName || args.bundleId || 'this app';

	if (action === 'open' || action === 'snapshot' || action === 'screenshot' || action === 'scroll' || action === 'click' || action === 'type' || action === 'press') {
		if (action === 'screenshot' && args.fullScreen === true) return 'See your whole screen (every window, not just one app)';
		if (action === 'type') {
			const text = String(args.text || '');
			const breaks = (text.match(/\r\n|\r|\n/g) || []).length;

			return `Type into ${app}${breaks ? ` (${breaks} line break${breaks > 1 ? 's' : ''}: each one acts like pressing Return, which can send or run something)` : ''}:\n"${showText(text)}"`;
		}
		if (action === 'press' && dangerousKeys(parseKeys(args.keys))) return `Press ${args.keys} in ${app} (this can send, confirm, close or delete something)`;
		if (action === 'click' && riskyElement(args.elementTitle)) return `Click "${args.elementTitle}" in ${app}`;
		if (!state.allowed.has(args.bundleId)) return `Let the model use ${app}`;
	}

	return null;
}

/** Keeps actions at a human pace: a minimum gap, a per-minute cap, and a check-in after a long run. */
class RateLimiter {
	constructor({ perMinute = 60, minGapMs = 300, checkInAfter = 150, now = () => Date.now() } = {}) {
		Object.assign(this, { perMinute, minGapMs, checkInAfter, now });
		this.times = [];
		this.sinceCheckIn = 0;
	}

	/** { wait: ms to sleep first } or { refuse: why } or { checkIn: true } */
	next() {
		const t = this.now();

		this.times = this.times.filter((x) => t - x < 60_000);
		if (this.times.length >= this.perMinute) return { refuse: `More than ${this.perMinute} computer actions in a minute: slow down.` };
		if (this.sinceCheckIn >= this.checkInAfter) return { checkIn: true };
		const last = this.times[this.times.length - 1];
		const wait = last === undefined ? 0 : Math.max(0, this.minGapMs - (t - last));

		this.times.push(t + wait);
		this.sinceCheckIn += 1;

		return { wait };
	}

	checkedIn() {
		this.sinceCheckIn = 0;
	}

	reset() {
		this.times = [];
		this.sinceCheckIn = 0;
	}
}

/** A point in a screenshot (pixels) to a point on the screen (points), given where the shot's window sits. */
function toScreenPoint(px, py, shot) {
	return { x: Math.round(shot.windowX + px / shot.scale), y: Math.round(shot.windowY + py / shot.scale) };
}

module.exports = { RateLimiter, appDenied, approvalReason, dangerousKeys, parseKeys, riskyElement, showText, toScreenPoint, DENIED_BUNDLES, DENIED_PREFIXES };
