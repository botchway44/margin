// The first-run page's view code. Focus order: Back, then the title (focused when a screen opens), then the rows, then the buttons, so Tab from the
// title goes straight to the choices and Shift+Tab reaches Back.
//  It draws what the machine says (through copy.js) and sends the person's clicks to the bridge. No decisions here:
// which screen, which buttons and what they say all come from firstrun/machine.js and firstrun/copy.js.
'use strict';

// the actions the bridge has its own call for; every other click only changes the screen and goes through `go`
const DIRECT = ['start', 'pause', 'resume', 'cancel', 'skip', 'pickFile', 'checkAgain'];
const el = (id) => document.getElementById(id);
const bridge = () => window.desktop && window.desktop.firstrun;
let shown = '';
let screenName = '';
let busy = false;
let confirming = false; // the page's own question "Stop and delete ...?" (view code only: it is not a state of the machine)
let latest = null;
let announced = ''; // the last words put in the polite status line (it changes with the screen or state, never with a tick)

function make(tag, className, text) {
	const node = document.createElement(tag);

	if (className) node.className = className;
	if (text !== undefined) node.textContent = text;

	return node;
}

async function act(name, arg) {
	const b = bridge();

	if (!b || busy) return;
	busy = true;
	el('error').hidden = true;
	try {
		const answer = DIRECT.includes(name) ? await b[name](arg) : await b.go(name, arg);

		if (answer && answer.ok === false) {
			el('error').textContent = 'That did not work. Please try again.';
			el('error').hidden = false;
		}
	} finally {
		busy = false;
	}
	await refresh();
}

function control(item, kind) {
	const node = make('button', kind, '');

	node.type = 'button';
	node.setAttribute('data-testid', `${kind === 'row' ? 'row' : 'btn'}-${item.testid || item.arg || item.act}`);
	if (kind === 'row') {
		node.append(make('span', 'row-label', item.label), make('span', 'row-line', item.line));
	} else {
		node.textContent = item.label;
		if (item.primary) node.classList.add('primary');
	}
	// aria-disabled, not disabled: the reason stays readable and the control stays in the tab order
	if (item.disabled) node.setAttribute('aria-disabled', 'true');
	if (item.danger) node.classList.add('danger');
	node.addEventListener('click', () => {
		if (item.disabled) return;
		if (item.confirm || item.act === 'keep') { confirming = Boolean(item.confirm); if (latest) render(latest); return; } // asks (or stops asking); nothing is sent
		confirming = false;
		void act(item.act, item.arg);
	});

	return node;
}

function render(state) {
	latest = state;
	if (screenName !== state.screen) confirming = false;
	const v = window.FirstRunCopy.view(state, { confirmCancel: confirming });
	const key = JSON.stringify([state.screen, v]);

	if (key === shown) return;
	const focused = document.activeElement && document.activeElement.getAttribute('data-testid');
	const changed = screenName !== state.screen;

	shown = key;
	screenName = state.screen;
	document.body.setAttribute('data-screen', state.screen);
	el('title').textContent = v.title;
	el('dot').hidden = !v.dot;
	el('dot').className = `dot ${v.dot}`;
	el('dot').setAttribute('aria-label', v.dotLabel || '');
	el('bar').hidden = !v.bar;
	if (v.bar) {
		el('bar').setAttribute('aria-valuenow', String(Math.round(v.bar.value * 100)));
		el('bar').setAttribute('aria-valuetext', v.bar.text);
		const fill = el('bar').firstElementChild;

		if (fill instanceof HTMLElement) fill.style.width = `${(v.bar.value * 100).toFixed(1)}%`;
	}
	el('card').hidden = !v.card;
	el('card').replaceChildren(...(v.card ? [make('div', 'card-label', v.card.label), make('div', 'card-line', v.card.line)] : []));
	el('lines').replaceChildren(...v.lines.map((l) => make('p', `line ${l.tone}`, l.text)));
	el('rows').hidden = v.rows.length === 0; // an empty list is not read out
	el('rows').replaceChildren(...v.rows.map((r) => { const li = make('li'); li.append(control(r, 'row')); return li; }));
	el('back').replaceChildren(...v.buttons.filter((b) => b.act === 'back').map((b) => control(b, 'quiet')));
	el('buttons').replaceChildren(...v.buttons.filter((b) => b.act !== 'back').map((b) => control(b, 'btn')));
	const words = [v.title, v.dotLabel].filter(Boolean).join('. ');

	if (words !== announced) { announced = words; el('status').textContent = words; }
	if (changed) {
		window.scrollTo(0, 0);
		el('title').focus({ preventScroll: true });
	} else if (focused) {
		const same = document.querySelector(`[data-testid="${focused}"]`);

		// the control that had focus is gone (Pause became Resume, or the question replaced Cancel): the title, never the destructive button
		if (same instanceof HTMLElement) same.focus({ preventScroll: true });
		else el('title').focus({ preventScroll: true });
	}
}

async function refresh() {
	const b = bridge();

	void askLeave();

	if (!b || window.firstrunFreeze) return;
	const state = await b.state();

	if (state) render(state);
}

// "Back to Margin": only on a chooser that was opened from the chat (the main process says so); one plain control, no change to files.
// The page can load before the main process has finished setting the bridge up (it answers null then): ask again until it answers true or false.
let leaveKnown = false;

async function askLeave() {
	const b = bridge();

	if (leaveKnown || !b) return;
	const can = await b.go('canLeave');

	if (can === null || can === undefined) return;
	leaveKnown = true;
	if (can !== true) return;
	el('leave').hidden = false;
	let leaving = false; // one click is enough; a second while it works does nothing
	const button = el('leave-button');

	button.addEventListener('click', async () => {
		if (leaving) return;
		leaving = true;
		button.setAttribute('aria-disabled', 'true');
		const result = await b.go('leave');

		if (!result || result.ok !== true) { leaving = false; button.removeAttribute('aria-disabled'); } // it did not leave: the button works again
	});
}

window.firstrunRender = render; // (and window.firstrunFreeze = true stops the refresh) lets a test draw a screen the machine cannot reach on this Mac (for example "move to Applications")
void refresh();
setInterval(() => void refresh(), 1000);
