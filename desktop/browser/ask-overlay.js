// The page of Margin's overlay views above the live page (see ask-overlay.html). One page, one REGION per view: `?kind=toolbar` draws the ask toolbar, `?kind=popover` the comment box next to a picked element.
// The app tells it what to draw ({ kind, content, layout }) and hears back only small messages (ask-overlay-preload.js allows a short list, the app checks each again). Nothing here reads the page under it.
// `menu` regions (the panel's dropdowns) are the next part: a list of items drawn the same way, chosen items sent back as one validated message.
(function () {
	const core = globalThis.AskOverlayCore;
	const PAD = core.PAD;
	const params = new URLSearchParams(location.search);
	const kind = params.get('kind') === 'popover' ? 'popover' : 'toolbar';
	const api = globalThis.askOverlay;
	const wrap = document.getElementById('wrap');
	const live = document.getElementById('live');
	const NS = 'http://www.w3.org/2000/svg';
	const ICONS = {
		select: 'M5 3l11 6-5 1.5L9 16z',
		area: 'M3 3h2M8 3h2M13 3h2M3 8v2M15 8v2M3 15h2M8 15h2M13 15h2',
		draw: 'M3 15l1-4 8-8 3 3-8 8zM11 4l3 3',
		shape: 'M3 4h12v10H3z',
		text: 'M4 4h10M9 4v11M7 15h4',
		more: 'M4 9h.01M9 9h.01M14 9h.01',
		close: 'M4 4l10 10M14 4L4 14',
		check: 'M3 9.5l4 4 8-9',
		trash: 'M4 5h10M7 5V3h4v2M5.5 5l.7 10h5.6l.7-10',
		reset: 'M3 9a6 6 0 1 0 2-4.5M3 3v3h3',
		collapse: 'M4 7l5 5 5-5',
		add: 'M3 9l12-6-4 12-2-5z'
	};
	const GRIP = 'M7 4h.01M7 9h.01M7 14h.01M11 4h.01M11 9h.01M11 14h.01';

	/** The first element under `root` that matches `selector`, as an HTMLElement (querySelector alone says only Element, which has no focus() or style). */
	const pick = (/** @type {ParentNode} */ root, /** @type {string} */ selector) => {
		const found = root.querySelector(selector);

		return found instanceof HTMLElement ? found : null;
	};
	const el = (tag, attrs = {}, kids = []) => {
		const node = document.createElement(tag);

		for (const [k, v] of Object.entries(attrs)) {
			if (v === undefined || v === null || v === false) continue;
			if (k === 'class') node.className = v;
			else node.setAttribute(k, v === true ? '' : String(v));
		}

		for (const kid of kids) node.append(kid);

		return node;
	};
	const icon = (name, d) => {
		const svg = document.createElementNS(NS, 'svg');

		svg.setAttribute('viewBox', '0 0 18 18');
		svg.setAttribute('aria-hidden', 'true');
		const path = document.createElementNS(NS, 'path');

		path.setAttribute('d', d || ICONS[name]);
		svg.append(path);

		return svg;
	};
	const say = (text) => {
		live.textContent = '';
		setTimeout(() => (live.textContent = text), 20);
	};

	let spec = { content: {}, layout: {} };
	let menu = null; // 'colour' | 'more' | null
	let collapsed = false;
	let lastSize = '';

	/** The whole content's box and where the toolbar (or the comment box) sits in it, in CSS px: the app places the view from this. */
	function report() {
		const target = wrap.querySelector(kind === 'toolbar' ? '.tb' : '.c');

		wrap.style.transform = '';
		const r = wrap.getBoundingClientRect();
		const t = target ? target.getBoundingClientRect() : r;
		// a menu is drawn beside the toolbar, not inside its box: the view must hold it too, so the content box is everything drawn
		let l = r.left;
		let tp = r.top;
		let rt = r.right;
		let bt = r.bottom;

		for (const m of wrap.querySelectorAll('.menu')) {
			const mr = m.getBoundingClientRect();

			l = Math.min(l, mr.left);
			tp = Math.min(tp, mr.top);
			rt = Math.max(rt, mr.right);
			bt = Math.max(bt, mr.bottom);
		}

		// the whole content starts at the view's corner (a menu above the toolbar pushes everything down by its height)
		wrap.style.transform = `translate(${Math.round(r.left - l)}px, ${Math.round(r.top - tp)}px)`; // r is the wrap's own box: it already starts PAD in, so the content starts at PAD
		// the view is PAD bigger than the content on every side (a shadow, the badge); tx and ty say where the content box starts in it
		const size = { w: Math.ceil(rt - l) + 2 * PAD, h: Math.ceil(bt - tp) + 2 * PAD, tx: Math.round(t.left - l) + PAD, ty: Math.round(t.top - tp) + PAD, tw: Math.ceil(t.width), th: Math.ceil(t.height) };
		const key = JSON.stringify(size);

		if (key === lastSize || size.w < 1 || size.h < 1) return;
		lastSize = key;
		if (kind === 'toolbar') api.send('ask-toolbar:size', size);
		else api.send('ask-overlay:size', { w: size.w, h: size.h });
	}

	// ---- the toolbar -------------------------------------------------------------------------------------
	let drag = null; // { x0, y0, dx, dy, at }

	function button(name, label, extra = {}, shape = name) {
		return el('button', { type: 'button', 'aria-label': label, title: label, 'data-testid': `ov-${name}`, ...extra }, [icon(shape)]);
	}

	function tool(name, label, pressed) {
		const b = button(`tool-${name}`, label, { 'aria-pressed': pressed ? 'true' : 'false', 'data-roving': true }, name);

		b.addEventListener('click', () => {
			closeMenu();
			api.send('ask-toolbar:tool', { name });
		});

		return b;
	}

	function closeMenu() {
		if (!menu) return;
		menu = null;
		renderToolbar();
	}

	function renderToolbar() {
		const c = spec.content;
		const layout = spec.layout || {};
		const touch = layout.touch === true;
		const tier = core.tierFor(layout.avail, touch);
		const palette = Array.isArray(c.palette) ? c.palette : [];
		const side = core.menuSide(layout.room, 130);

		document.documentElement.classList.toggle('touch', touch);
		wrap.classList.toggle('down', menu !== null && side === 'down');
		wrap.className = (menu !== null && side === 'down' ? 'down' : '') + (spec.layout && spec.layout.dragging ? ' dragging' : '');

		const hint = el('p', { id: 'hint', 'data-testid': 'ov-hint', role: 'status', title: c.hint || '' });

		hint.textContent = layout.dragging ? '' : c.hint || '';

		if (collapsed) {
			const b = el('button', { type: 'button', 'aria-label': 'Open the ask tools', title: 'Open the ask tools', 'data-testid': 'ov-expand', class: 'tb' }, [icon('select')]);

			b.style.width = 'var(--s)';
			b.style.padding = '0';
			b.addEventListener('click', () => {
				collapsed = false;
				api.send('ask-toolbar:tool', { name: 'expand' });
				renderToolbar();
			});
			wrap.replaceChildren(b);
			position();
			report();

			return;
		}

		const grip = el('button', { type: 'button', class: 'grip', 'aria-label': 'Move the ask toolbar', title: 'Move the ask toolbar (drag, or use the arrow keys; double-click puts it back)', 'data-testid': 'ov-grip', 'data-roving': true }, [icon('grip', GRIP)]);

		grip.addEventListener('pointerdown', gripDown);
		grip.addEventListener('pointermove', gripMove);
		grip.addEventListener('pointerup', (e) => gripUp(e, true));
		grip.addEventListener('lostpointercapture', (e) => gripUp(e, true));
		grip.addEventListener('dblclick', () => {
			api.send('ask-toolbar:reset', {});
			say('Back at the bottom');
		});
		grip.addEventListener('keydown', (e) => {
			const step = core.gripKey(e.key, e.shiftKey);

			if (!step) return;
			e.preventDefault();
			if (step.reset) {
				api.send('ask-toolbar:reset', {});
				say('Back at the bottom');
			} else {
				api.send('ask-toolbar:nudge', { dx: step.dx, dy: step.dy });
				say('Moved');
			}
		});

		const add = el('button', { type: 'button', class: tier === 'full' ? 'add' : 'add icon', 'aria-label': 'Add to chat', title: 'Add to chat', 'data-testid': 'ov-add', disabled: c.ready === true ? undefined : true }, tier === 'full' ? ['Add to chat'] : [icon('add')]);

		add.addEventListener('click', () => api.send('ask-toolbar:tool', { name: 'add' }));

		const colour = el('button', { type: 'button', 'aria-label': 'Ink colour', 'aria-expanded': menu === 'colour' ? 'true' : 'false', 'aria-haspopup': 'true', title: 'Ink colour', 'data-testid': 'ov-colour', 'data-roving': true }, [el('span', { class: 'dot' })]);

		colour.firstChild.style.background = palette[c.colour] || '#c2410c';
		colour.addEventListener('click', () => {
			menu = menu === 'colour' ? null : 'colour';
			renderToolbar();
		});

		const more = button('more', 'More');

		more.setAttribute('aria-expanded', menu === 'more' ? 'true' : 'false');
		more.setAttribute('aria-haspopup', 'true');
		more.setAttribute('data-roving', '');
		more.addEventListener('click', () => {
			menu = menu === 'more' ? null : 'more';
			renderToolbar();
		});

		const close = button('close', 'Done (Esc)');

		close.setAttribute('data-roving', '');
		close.addEventListener('click', () => api.send('ask-toolbar:tool', { name: 'close' }));

		const bar = el('div', { class: 'tb', role: 'toolbar', 'aria-label': 'Ask tools', 'data-testid': 'ov-toolbar' }, [grip, tool('select', 'Pick sections of the page', c.tool === 'select')]);

		if (tier !== 'micro') bar.append(tool('area', 'Draw a box around part of the page', c.tool === 'area'), tool('draw', 'Pen', c.tool === 'draw'));

		if (tier === 'full' || tier === 'small') bar.append(tool('shape', 'Rectangle', c.tool === 'shape'), tool('text', 'Text note', c.tool === 'text'));

		bar.append(colour, more, add, close);

		if (menu === 'colour') {
			const m = el('div', { class: `menu swatches ${side}`, role: 'radiogroup', 'aria-label': 'Ink colour', 'data-testid': 'ov-colour-menu' });

			palette.forEach((hex, i) => {
				const sw = el('span', { class: 'sw' });

				sw.style.background = hex;
				const b = el('button', { type: 'button', role: 'radio', 'aria-checked': c.colour === i ? 'true' : 'false', 'aria-label': `Colour ${i + 1}`, 'data-testid': `ov-colour-${i}`, 'data-roving': true }, [sw]);

				b.addEventListener('click', () => {
					api.send('ask-toolbar:colour', { i });
					menu = null;
					renderToolbar();
				});
				m.append(b);
			});
			bar.append(m);
		} else if (menu === 'more') {
			/** @type {[string, string, () => void, boolean?][]} name, label, what it does, off */
			const items = [];

			if (tier === 'micro') items.push(['area', 'Draw a box around part of the page', () => api.send('ask-toolbar:tool', { name: 'area' })], ['draw', 'Pen', () => api.send('ask-toolbar:tool', { name: 'draw' })]);

			if (tier === 'tiny' || tier === 'micro') items.push(['shape', 'Rectangle', () => api.send('ask-toolbar:tool', { name: 'shape' })], ['text', 'Text note', () => api.send('ask-toolbar:tool', { name: 'text' })]);

			items.push(['trash', 'Delete the picked block', () => api.send('ask-toolbar:tool', { name: 'trash' }), c.pending !== true], ['reset', 'Move to the bottom', () => { api.send('ask-toolbar:reset', {}); say('Back at the bottom'); }], ['collapse', 'Collapse', () => { collapsed = true; api.send('ask-toolbar:tool', { name: 'collapse' }); }]);
			const m = el('div', { class: `menu ${side}`, role: 'menu', 'aria-label': 'More', 'data-testid': 'ov-more-menu' });

			for (const [name, label, run, off] of items) {
				const b = el('button', { type: 'button', role: 'menuitem', 'data-testid': `ov-more-${name}`, 'data-roving': true, disabled: off ? true : undefined }, [icon(name), label]);

				b.addEventListener('click', () => {
					menu = null;
					run();
					renderToolbar();
				});
				m.append(b);
			}

			bar.append(m);
		}

		wrap.replaceChildren(...(menu !== null && side === 'down' ? [bar, hint] : [hint, bar]));
		if (menu !== null) pick(wrap, '.menu button:not(:disabled)')?.focus();
		position();
		report();
	}

	/** In a drag the view is the whole live area and the toolbar is drawn where the app says (and then where the pointer takes it); otherwise the content sits at the view's corner. */
	function position() {
		const l = spec.layout || {};

		if (l.dragging && l.x !== undefined) {
			wrap.style.transform = '';
			const at = drag && drag.at ? drag.at : { x: l.x, y: l.y };
			const t = wrap.querySelector('.tb');
			const base = t ? t.getBoundingClientRect().left - wrap.getBoundingClientRect().left : 0;
			const top = t ? t.getBoundingClientRect().top - wrap.getBoundingClientRect().top : 0;

			wrap.style.left = `${Math.round(at.x - base)}px`;
			wrap.style.top = `${Math.round(at.y - top)}px`;
		} else {
			wrap.style.left = `${PAD}px`;
			wrap.style.top = `${PAD}px`;
		}
	}

	function barBox() {
		const t = wrap.querySelector('.tb');

		return t ? t.getBoundingClientRect() : { width: 0, height: 0 };
	}

	function gripDown(e) {
		if (e.button !== 0) return;
		e.preventDefault();
		e.currentTarget.setPointerCapture(e.pointerId);
		const t = wrap.querySelector('.tb').getBoundingClientRect();

		// where the pointer holds the toolbar: the toolbar follows the pointer by this much, in whatever view the pointer is in (the view becomes the whole live area while it is held)
		drag = { at: null, ox: e.clientX - t.left, oy: e.clientY - t.top, pointer: e.pointerId };
		api.send('ask-toolbar:drag-start', {});
	}

	function gripMove(e) {
		if (!drag) return;
		drag.last = { x: e.clientX, y: e.clientY };
		moveDrag();
	}

	function moveDrag() {
		const l = spec.layout || {};

		if (!drag || !drag.last || !l.dragging || l.x === undefined) return; // the app has not said the view is the whole live area yet: the move is applied the moment it does
		const b = barBox();
		const m = 8;
		const x = Math.min(Math.max(drag.last.x - drag.ox, m), Math.max(m, window.innerWidth - m - b.width));
		const y = Math.min(Math.max(drag.last.y - drag.oy, m), Math.max(m, window.innerHeight - m - b.height));

		drag.at = { x, y };
		position();
	}

	function gripUp(e, commit) {
		if (!drag) return;
		const d = drag;

		drag = null;

		try {
			e.currentTarget.releasePointerCapture(d.pointer);
		} catch { /* already released */ }

		if (e.type === 'pointerup' && typeof e.clientX === 'number') {
			d.last = { x: e.clientX, y: e.clientY };
			drag = d;
			moveDrag();
			drag = null;
		}

		const at = d.at || (spec.layout && spec.layout.x !== undefined ? { x: spec.layout.x, y: spec.layout.y } : null);

		if (commit && at) api.send('ask-toolbar:drag-end', { x: at.x, y: at.y });
		else api.send('ask-toolbar:drag-cancel', {});
	}

	// Escape: during a drag it puts the toolbar back; with a menu open it closes the menu; otherwise it leaves the tools (the chat page ends picking and takes the focus back)
	window.addEventListener('keydown', (e) => {
		if (kind !== 'toolbar' || e.key !== 'Escape') return;
		e.preventDefault();
		if (drag) {
			drag = null;
			api.send('ask-toolbar:drag-cancel', {});
		} else if (menu) closeMenu();
		else api.send('ask-toolbar:tool', { name: 'close' });
	});
	window.addEventListener('blur', () => {
		if (kind === 'toolbar' && drag) gripUp({ currentTarget: wrap.querySelector('.grip') ?? document.body }, true);
	});

	// arrows walk the buttons of the toolbar (one tab stop; the roving focus every Margin toolbar has)
	wrap.addEventListener('keydown', (e) => {
		if (kind !== 'toolbar' || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
		const inMenu = Boolean(document.activeElement && document.activeElement.closest('.menu'));
		const items = [...wrap.querySelectorAll(inMenu ? '.menu [data-roving]:not(:disabled)' : '.tb > [data-roving]:not(:disabled)')].filter((node) => node instanceof HTMLElement);
		const at = items.findIndex((node) => node === document.activeElement);

		if (at === -1) return;
		if (document.activeElement && document.activeElement.classList.contains('grip')) return; // the grip's own arrows move the toolbar
		const forward = inMenu ? e.key === 'ArrowDown' || e.key === 'ArrowRight' : e.key === 'ArrowRight' || e.key === 'ArrowDown';
		const backward = inMenu ? e.key === 'ArrowUp' || e.key === 'ArrowLeft' : e.key === 'ArrowLeft' || e.key === 'ArrowUp';

		if (!forward && !backward) return;
		e.preventDefault();
		items[(at + (forward ? 1 : items.length - 1)) % items.length].focus();
	});

	// ---- the comment box -----------------------------------------------------------------------------------
	let commentId = null;

	/** The same pick changed under the box (Shift-click added a block): what is said about it is updated IN PLACE, so the words being typed and the focus stay where they are. */
	function updateComment() {
		const c = spec.content;
		const box = pick(wrap, '.c');

		if (!box) return false;
		box.querySelector('.chip').textContent = c.label || 'section';
		box.querySelector('[data-testid="ov-comment-preview"]').textContent = c.mode === 'pending' ? c.preview || '' : '';
		const badge = pick(box, '.badge');

		badge.textContent = String(c.n || '');
		badge.style.display = c.n ? '' : 'none';
		if ((spec.layout || {}).avail > 0) box.style.width = `${Math.min(340, spec.layout.avail)}px`;
		report();

		return true;
	}

	function renderComment() {
		const c = spec.content;

		if (commentId === c.id && updateComment()) return;
		commentId = c.id;
		const input = el('input', { type: 'text', 'aria-label': 'Tell the model what to change', placeholder: 'Tell the model what to change', maxlength: 1000, autocomplete: 'off', 'data-testid': 'ov-comment-field' });
		const ok = el('button', { type: 'submit', class: 'ok', 'aria-label': c.mode === 'editing' ? 'Save the comment' : 'Add to chat', title: c.mode === 'editing' ? 'Save the comment' : 'Add to chat', 'data-testid': 'ov-comment-add' }, [icon('check')]);
		const form = el('form', {}, [input, ok]);
		const box = el('div', { class: 'c', role: 'group', 'aria-label': 'Comment on the picked section', 'data-testid': 'ov-comment' }, [el('span', { class: 'badge', 'data-testid': 'ov-comment-n', 'aria-hidden': 'true' }, [String(c.n || '')]), el('div', { class: 'line' }, [el('span', { class: 'chip' }, [c.label || 'section']), el('span', { class: 'prev', 'data-testid': 'ov-comment-preview' }, [c.mode === 'pending' ? c.preview || '' : ''])]), form]);

		if (!c.n) box.querySelector('.badge').style.display = 'none';
		input.value = c.value || '';
		form.addEventListener('submit', (e) => {
			e.preventDefault();
			api.send('ask-overlay:submit', { id: c.id, text: input.value });
		});
		input.addEventListener('keydown', (e) => {
			if (e.key === 'Enter' && !e.isComposing) {
				e.preventDefault();
				api.send('ask-overlay:submit', { id: c.id, text: input.value });

				return;
			}

			if (e.key !== 'Escape' || e.isComposing) return; // Escape that ends a composition is not "close"
			e.preventDefault();
			e.stopPropagation();
			if (core.escapeStep(input.value) === 'clear') input.value = '';
			else api.send('ask-overlay:cancel', { id: c.id });
		});
		box.addEventListener('keydown', (e) => {
			if (e.key === 'Escape' && e.target !== input) {
				e.preventDefault();
				api.send('ask-overlay:cancel', { id: c.id });
			}
		});
		document.documentElement.classList.toggle('touch', (spec.layout || {}).touch === true);
		// never wider than the live area (a 320 px panel): the box takes what there is, up to 340 px
		if ((spec.layout || {}).avail > 0) box.style.width = `${Math.min(340, spec.layout.avail)}px`;
		wrap.replaceChildren(box);
		if (spec.layout && spec.layout.focus === true) input.focus();
		report();
	}

	let current = '';

	api.onRender((next) => {
		// the app asks a drag that ended outside this view to commit where it stands: nothing is redrawn
		if (next.layout && next.layout.commit) {
			if (drag) gripUp({ currentTarget: wrap.querySelector('.grip') ?? document.body }, true);

			return;
		}

		const prev = spec;

		spec = next;
		const key = JSON.stringify([next.content, (next.layout || {}).avail, (next.layout || {}).touch, (next.layout || {}).room]);
		const dragChanged = Boolean(prev.layout && prev.layout.dragging) !== Boolean(next.layout && next.layout.dragging);

		if (next.layout && next.layout.said) say(next.layout.said);

		if (kind === 'toolbar') {
			// the toolbar is NOT rebuilt when a drag starts or ends: the grip under the pointer must stay the same element, or the pointer capture is lost
			if (dragChanged) {
				wrap.classList.toggle('dragging', Boolean(next.layout && next.layout.dragging));
				if (next.layout && next.layout.dragging) {
					menu = null;
					for (const m of wrap.querySelectorAll('.menu')) m.remove();
				}
			}
			if (key !== current) {
				current = key;
				const keep = document.activeElement && document.activeElement.getAttribute && document.activeElement.getAttribute('data-testid');

				renderToolbar();
				if (keep && !menu) pick(wrap, `[data-testid="${keep}"]`)?.focus({ preventScroll: true });
			}
			if (drag) moveDrag();
			else position();
		} else if (key !== current) {
			current = key;
			renderComment();
		}
	});

	new ResizeObserver(() => report()).observe(wrap);
})();
