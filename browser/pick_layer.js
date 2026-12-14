// The pick layer (docs/plans/pick-on-live-page.md, S4b). ONE function expression, called as (<this file>)(action, arg) in the ISOLATED world 7183 of the live page
// (desktop/browser/ask.js): the page shares the DOM with it but not its JavaScript, so it cannot replace the functions used here, read what they answer, or call into
// the layer. It returns a JSON string (or, for `next`, a promise of one).
//
//   start    arg { nonce, look }  puts a pick layer over the page: one host in a CLOSED shadow root, in the top layer (popover), key styles inline !important
//   next     arg { wait }         waits (at most `wait` ms) for the next event: pick, drop, bubble, exit, changed, ended, or idle
//   marks    arg { marks, hot }   the picks that are cards now (id, number) and the one lit; pending picks become cards, picks no card names are removed
//   drop     arg { id }           removes a pending pick
//   stop                          removes the layer
//   whole    arg { max }          the visible words of the whole page (a text card), in order, with its headings
//   helpers                       the pure helpers below, for tests
//
// What it records: the KIND of a block, its VISIBLE words only, its heading path and a locator. Never HTML, an attribute, a script, hidden or off-screen text,
// an input, textarea, select or contenteditable value. A link gives its words and its host. An image gives its alt. Every event the layer sends was started by a
// TRUSTED (real) input event (event.isTrusted), so a page that fakes a click or a key can do nothing here. No text field is ever drawn: the comment is typed in
// Margin's own bar, not in the page (a key typed in a page's renderer is seen by the page's own listeners).
function (action, arg) {
	'use strict';

	var WORD_CAP = 4000; // one pick's words, in characters
	var NODE_CAP = 5000; // nodes one text walk or heading search looks at
	var WHOLE_NODE_CAP = 40000;
	var CLIMB = 12;
	var MAX_BLOCKS = 20;
	var SKIP_TAGS = { SCRIPT: 1, STYLE: 1, TEMPLATE: 1, NOSCRIPT: 1, HEAD: 1, META: 1, LINK: 1, TITLE: 1, INPUT: 1, TEXTAREA: 1, SELECT: 1, OPTION: 1, OPTGROUP: 1, DATALIST: 1, IFRAME: 1, FRAME: 1, OBJECT: 1, EMBED: 1, CANVAS: 1, SVG: 1, VIDEO: 1, AUDIO: 1, MATH: 1 };
	var INLINE_DISPLAY = { inline: 1, 'inline-block': 1, 'inline-flex': 1, 'inline-grid': 1, 'inline-table': 1, contents: 1, ruby: 1 };
	var STOP_TAGS = { BODY: 1, HTML: 1, TABLE: 1, TBODY: 1, THEAD: 1, TFOOT: 1, TR_GROUP: 1, UL: 1, OL: 1, DL: 1, FORM: 1, MAIN: 1, NAV: 1, HEADER: 1, FOOTER: 1 };
	var G = globalThis;
	var KEY = '__marginPick';

	// ------------------------------------------------------------------ pure helpers

	/** Invisible and direction-changing characters out; every run of spaces one space. */
	function tidy(s) {
		return String(s).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f​-‏‪-‮⁠-⁤⁦-⁩﻿]/g, '').replace(/\s+/g, ' ');
	}

	function clip(s, n) {
		var chars = Array.from(s);

		return chars.length > n ? chars.slice(0, n).join('') : s;
	}

	function fnv1a(s) {
		var h = 0x811c9dc5;

		for (var i = 0; i < s.length; i++) {
			h ^= s.charCodeAt(i);
			h = Math.imul(h, 0x01000193) >>> 0;
		}

		return ('00000000' + h.toString(16)).slice(-8);
	}

	function parentOf(n) {
		if (n.parentElement) return n.parentElement;
		var root = n.getRootNode && n.getRootNode();

		return root && root.nodeType === 11 && root.host ? root.host : null; // out of an open shadow root into its host
	}

	function headingLevel(el) {
		var m = /^H([1-6])$/.exec(el.tagName || '');

		return m ? Number(m[1]) : 0;
	}

	function docRect(r) {
		return { left: r.left + window.scrollX, top: r.top + window.scrollY, right: r.right + window.scrollX, bottom: r.bottom + window.scrollY };
	}

	/** Whether an ELEMENT is something a person cannot see: its words never count. */
	function hiddenElement(el, cs) {
		if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return true;
		if (el.isContentEditable) return true;
		if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || Number(cs.opacity) === 0) return true;
		if (parseFloat(cs.fontSize) === 0) return true;
		if (/^(transparent|rgba?\(\s*\d+[ ,]+\d+[ ,]+\d+\s*[,/]\s*0(\.0+)?\s*\))$/.test(cs.color)) return true;
		if (parseFloat(cs.textIndent) <= -999) return true;

		var r = el.getBoundingClientRect();

		// a "screen-reader only" box: 1px or less and clipped
		if ((r.width <= 1 || r.height <= 1) && (cs.overflow !== 'visible' || (cs.clip && cs.clip !== 'auto') || (cs.clipPath && cs.clipPath !== 'none'))) return true;

		// entirely off the page's scroll area (to the left or above: those cannot be scrolled to)
		if (r.width > 0 || r.height > 0) {
			var d = docRect(r);

			if (d.right <= 0 || d.bottom <= 0) return true;
		}

		return false;
	}

	/** Whether a TEXT NODE is drawn at all (a closed <details>, an element with no box, off the page). */
	function textRendered(node) {
		var range = document.createRange();

		range.selectNodeContents(node);
		var rects = range.getClientRects();

		for (var i = 0; i < rects.length; i++) {
			var r = rects[i];

			if (r.width <= 0 && r.height <= 0) continue;
			var d = docRect(r);

			if (d.right > 0 && d.bottom > 0) return true;
		}

		return false;
	}

	/**
	 * The visible words of some elements, as lines (a new line where a block ends). Iterative (a hostile page can nest 100,000 deep), capped by nodes and characters.
	 * Skips scripts, styles, templates, noscript, every field (input, textarea, select: their VALUES are never read), contenteditable, frames, anything hidden.
	 * A link adds its host in brackets; an image adds its alt. Open shadow roots are entered.
	 */
	function walkText(roots, opts) {
		var charCap = opts.chars;
		var nodeCap = opts.nodes;
		var lines = [];
		var cur = '';
		var total = 0;
		var nodes = 0;
		var cut = false;
		var stack = [];

		function flush() {
			var t = cur.replace(/ +/g, ' ').trim();

			cur = '';

			if (t) {
				lines.push(t);
				total += Array.from(t).length + 1;
			}
		}

		for (var r = roots.length - 1; r >= 0; r--) stack.push({ n: roots[r] });

		while (stack.length) {
			if (total > charCap) {
				cut = true;
				break;
			}

			if (nodes++ > nodeCap) {
				cut = true;
				break;
			}

			var item = stack.pop();

			if (item.leave) {
				if (item.leave.tagName === 'A' && item.host) cur += ' (' + item.host + ')';
				if (item.block) flush();
				continue;
			}

			var n = item.n;

			if (n.nodeType === 3) {
				var v = tidy(n.nodeValue);

				if (!v.trim()) {
					if (cur && !/ $/.test(cur)) cur += ' ';
					continue;
				}

				if (textRendered(n)) cur += v;
				continue;
			}

			if (n.nodeType !== 1 && n.nodeType !== 11) continue;

			if (n.nodeType === 1) {
				if (SKIP_TAGS[n.tagName]) continue;

				var cs = getComputedStyle(n);

				if (hiddenElement(n, cs)) continue;

				if (n.tagName === 'IMG') {
					var alt = tidy(n.getAttribute('alt') || '').trim();

					if (alt) cur += ' ' + alt + ' ';
					continue;
				}

				if (n.tagName === 'BR' || n.tagName === 'HR') {
					flush();
					continue;
				}

				var block = !INLINE_DISPLAY[cs.display];
				var host = '';

				if (n.tagName === 'A') {
					try {
						var u = new URL(n.href);

						if (u.protocol === 'http:' || u.protocol === 'https:') host = u.host;
					} catch (e) {
						host = '';
					}
				}

				if (block) flush();
				stack.push({ leave: n, block: block, host: host });
				var kids = n.tagName === 'SLOT' ? n.assignedNodes({ flatten: true }) : (n.shadowRoot ? n.shadowRoot.childNodes : n.childNodes);

				for (var i = kids.length - 1; i >= 0; i--) stack.push({ n: kids[i] });
			} else {
				for (var j = n.childNodes.length - 1; j >= 0; j--) stack.push({ n: n.childNodes[j] });
			}
		}

		flush();
		var text = lines.join('\n');

		if (Array.from(text).length > charCap) {
			text = clip(text, charCap);
			cut = true;
		}

		return { text: text, cut: cut };
	}

	function textOf(els) {
		return walkText(els, { chars: WORD_CAP, nodes: NODE_CAP }).text;
	}

	function kindOfElement(el, alt) {
		var tag = el.tagName;

		if (tag === 'IMG' || tag === 'PICTURE' || tag === 'FIGURE') return 'image';
		if (tag === 'LABEL') return 'field label';
		if (headingLevel(el)) return 'heading';
		if (tag === 'P' || tag === 'BLOCKQUOTE' || tag === 'PRE' || tag === 'DT' || tag === 'DD' || tag === 'FIGCAPTION') return 'paragraph';
		if (tag === 'LI') return 'list item';
		if (tag === 'TR') return 'row';
		if (tag === 'TD' || tag === 'TH') return alt ? 'cell' : null;
		if (tag === 'ARTICLE' || tag === 'SECTION' || el.getAttribute('role') === 'article') return 'card';

		// a plain box that has words of its own
		for (var c = el.firstChild, k = 0; c && k < 50; c = c.nextSibling, k++) if (c.nodeType === 3 && c.nodeValue.trim()) return INLINE_DISPLAY[getComputedStyle(el).display] ? null : 'paragraph';

		return null;
	}

	/** The block a click on `start` would take: { kind, els } or null. Climbs at most 12 levels, never to the page, a table or a whole region. */
	function blockOf(start, o) {
		var alt = Boolean(o && o.alt);
		var el = start && start.nodeType === 3 ? start.parentElement : start;
		var link = null;

		for (var i = 0; el && i < CLIMB; i++, el = parentOf(el)) {
			if (el.nodeType !== 1) return null;
			if (STOP_TAGS[el.tagName]) break;
			if (SKIP_TAGS[el.tagName]) return null;

			if (el.tagName === 'A') {
				if (!link) link = el;
				continue;
			}

			var kind = kindOfElement(el, alt);

			if (!kind) continue;

			if (kind === 'heading') return { kind: kind, els: headingSection(el) };

			return { kind: kind, els: [el] };
		}

		return link ? { kind: 'link', els: [link] } : null;
	}

	/** A heading with what follows it, up to the next heading of that level or higher (at most 60 siblings). */
	function headingSection(h) {
		var level = headingLevel(h);
		var els = [h];

		for (var s = h.nextElementSibling, k = 0; s && k < 60; s = s.nextElementSibling, k++) {
			var l = headingLevel(s);

			if (l && l <= level) break;
			els.push(s);
		}

		return els;
	}

	function prevInOrder(n) {
		if (n.previousSibling) {
			n = n.previousSibling;

			while (n.lastChild) n = n.lastChild;

			return n;
		}

		var up = n.parentNode;

		// out of an open shadow root into its host (an <a> or <area> parent has a `host` of its own: only a shadow root counts)
		return up && up.nodeType === 11 && up.host ? up.host : up;
	}

	/** "Report > Experience > Wasabi": the nearest headings above `el`, one per level, walking at most 5,000 nodes. Hidden headings never count. */
	function headingPath(el) {
		var level = headingLevel(el) || 7;
		var path = [];
		var n = prevInOrder(el);

		for (var steps = 0; n && steps < NODE_CAP && level > 1; steps++, n = prevInOrder(n)) {
			if (n.nodeType !== 1) continue;
			var l = headingLevel(n);

			if (!l || l >= level) continue;
			var t = walkText([n], { chars: 80, nodes: 60 }).text;

			if (!t) continue;
			path.unshift(clip(t.replace(/\s+/g, ' '), 80));
			level = l;
		}

		return clip(path.join(' > '), 200);
	}

	function idIsUnique(id) {
		try {
			return document.querySelectorAll('#' + CSS.escape(id)).length === 1;
		} catch (e) {
			return false;
		}
	}

	/** A CSS path from the nearest unique id (at most 12 levels), plus the hash of the words. */
	function locatorOf(block) {
		var el = block.els[0];
		var parts = [];
		var n = el;

		for (var depth = 0; n && n.nodeType === 1 && depth < CLIMB; depth++, n = n.parentElement) {
			if (n.id && idIsUnique(n.id)) {
				parts.unshift('#' + CSS.escape(n.id));
				break;
			}

			var index = 1;

			for (var s = n.previousElementSibling, k = 0; s && k < 2000; s = s.previousElementSibling, k++) if (s.tagName === n.tagName) index++;

			parts.unshift(n.tagName.toLowerCase() + ':nth-of-type(' + index + ')');
		}

		return { path: parts.join(' > '), hash: fnv1a(textOf(block.els)) };
	}

	function resolve(loc) {
		try {
			return document.querySelector(loc.path);
		} catch (e) {
			return null;
		}
	}

	var H = { blockOf: blockOf, fnv1a: fnv1a, headingPath: headingPath, locatorOf: locatorOf, resolve: resolve, textOf: textOf, tidy: tidy, walkText: walkText };

	if (action === 'helpers') return H;

	if (action === 'whole') {
		var max = Math.max(1, Math.min(WORD_CAP, Number(arg && arg.max) || WORD_CAP));
		var all = walkText([document.body], { chars: max, nodes: WHOLE_NODE_CAP });

		return JSON.stringify({ text: all.text, cut: all.cut });
	}

	// ------------------------------------------------------------------ the layer

	var S = G[KEY] || null;

	function say(ev) {
		if (!S) return;
		ev.trusted = true; // the layer only says what a trusted input (or its own observer) started
		if (S.waiters.length) S.waiters.shift()(ev);
		else if (S.queue.length < 50) S.queue.push(ev);
	}

	function stop() {
		var s = S;

		if (!s) return;
		S = null;
		delete G[KEY];

		for (var i = 0; i < s.cleanups.length; i++) {
			try {
				s.cleanups[i]();
			} catch (e) {
				/* already gone */
			}
		}

		var waiting = s.waiters.splice(0);

		for (var w = 0; w < waiting.length; w++) waiting[w]({ type: 'idle', trusted: true });
	}

	if (action === 'stop') {
		stop();

		return JSON.stringify({ ok: true });
	}

	if (action === 'next') {
		if (!S) return JSON.stringify({ type: 'ended', trusted: true, why: 'stopped' });
		if (S.queue.length) return JSON.stringify(S.queue.shift());
		var wait = Math.max(100, Math.min(30000, Number(arg && arg.wait) || 20000));

		return new Promise(function (done) {
			var waiter = function (ev) {
				clearTimeout(timer);
				done(JSON.stringify(ev));
			};
			var timer = setTimeout(function () {
				if (S) S.waiters.splice(S.waiters.indexOf(waiter), 1);
				done(JSON.stringify({ type: 'idle', trusted: true }));
			}, wait);

			S.waiters.push(waiter);
		});
	}

	if (action === 'marks') {
		if (!S) return JSON.stringify({ ok: false });
		var wanted = {};
		var list = arg && Array.isArray(arg.marks) ? arg.marks : [];

		for (var m = 0; m < list.length; m++) wanted[String(list[m].id)] = Number(list[m].n) || 0;

		S.entries.forEach(function (entry, id) {
			if (Object.prototype.hasOwnProperty.call(wanted, id)) {
				entry.card = true;
				entry.n = wanted[id];
				if (S.pendingId === id) S.pendingId = null;
			} else if (id !== S.pendingId) {
				S.entries.delete(id);
				entry.mo.disconnect();
			}
		});
		S.hot = arg && typeof arg.hot === 'string' ? arg.hot : null;
		S.draw();

		return JSON.stringify({ ok: true });
	}

	if (action === 'drop') {
		if (S && S.pendingId && (!arg || arg.id === S.pendingId)) S.dropPending(false);

		return JSON.stringify({ ok: true });
	}

	if (action !== 'start') return JSON.stringify({ ok: false, reason: 'unknown' });

	// ---- start
	stop();

	if (!document.documentElement || typeof HTMLElement.prototype.showPopover !== 'function') return JSON.stringify({ ok: false, reason: 'unsupported' });

	var color = function (v, fallback) {
		return typeof v === 'string' && v.length <= 90 && /^[#(),./%a-z0-9\s-]+$/i.test(v) ? v : fallback;
	};
	var look = arg && arg.look ? arg.look : {};
	var LOOK = {
		bubble: color(look.bubble, '#1d4ed8'),
		fill: color(look.fill, 'rgba(37, 99, 235, 0.12)'),
		grey: color(look.grey, '#6b7280'),
		hotFill: color(look.hotFill, 'rgba(37, 99, 235, 0.22)'),
		mark: color(look.mark, '#2563eb')
	};

	S = { cleanups: [], entries: new Map(), hot: null, nonce: String(arg && arg.nonce || 'p'), pendingId: null, queue: [], removals: [], seq: 0, waiters: [] };
	G[KEY] = S;
	var st = S;
	var host = document.createElement('div');
	var root = host.attachShadow({ mode: 'closed' });
	st.root = root; // kept in the isolated world's own state (the page cannot see it): the desktop test reads the marks from it
	var forced = {
		all: 'initial', animation: 'none', background: 'transparent', border: '0', bottom: '0', clip: 'auto', 'clip-path': 'none', color: 'initial', cursor: 'crosshair', display: 'block', filter: 'none',
		height: '100vh', inset: '0', left: '0', margin: '0', 'max-height': 'none', 'max-width': 'none', opacity: '1', outline: '0', overflow: 'hidden', padding: '0', 'pointer-events': 'auto',
		position: 'fixed', right: '0', top: '0', transform: 'none', transition: 'none', visibility: 'visible', width: '100vw', 'z-index': '2147483647'
	};

	function force() {
		host.setAttribute('popover', 'manual');
		Object.keys(forced).forEach(function (k) {
			host.style.setProperty(k, forced[k], 'important');
		});
	}

	force();
	var expected = {};

	Object.keys(forced).forEach(function (k) {
		expected[k] = host.style.getPropertyValue(k);
	});
	var css = document.createElement('style');

	css.textContent = [
		':host { all: initial; }',
		'.o { position: fixed; inset: 0; overflow: hidden; cursor: crosshair; }',
		'.box { position: fixed; box-sizing: border-box; pointer-events: none; border: 1.5px dashed ' + LOOK.mark + '; background: ' + LOOK.fill + '; border-radius: 4px; }',
		'.box.hot { border-style: solid; border-width: 2px; background: ' + LOOK.hotFill + '; }',
		'.box.gone { opacity: 0.45; border-color: ' + LOOK.grey + '; background: transparent; }',
		'.box.hover { background: ' + LOOK.fill + '; }',
		'.box.frame { border-color: ' + LOOK.grey + '; background: rgba(107, 114, 128, 0.1); display: flex; align-items: flex-start; justify-content: center; }',
		'.box.frame span { margin-top: 6px; padding: 2px 8px; border-radius: 9px; background: ' + LOOK.grey + '; color: #fff; font: 600 12px/18px system-ui, sans-serif; }',
		'.b { position: fixed; width: 28px; height: 28px; margin: 0; padding: 0; border: 1px solid #fff; border-radius: 50%; background: ' + LOOK.bubble + '; color: #fff; font: 600 12px/26px system-ui, sans-serif; text-align: center; cursor: pointer; }',
		'.b::before { content: ""; position: absolute; inset: -8px; }'
	].join('\n');
	root.appendChild(css);
	var overlay = document.createElement('div');

	overlay.className = 'o';
	root.appendChild(overlay);
	var hoverBox = document.createElement('div');

	hoverBox.className = 'box hover';
	hoverBox.style.display = 'none';
	overlay.appendChild(hoverBox);
	var frameBox = document.createElement('div');

	frameBox.className = 'box frame';
	frameBox.style.display = 'none';
	var frameLabel = document.createElement('span');

	frameLabel.textContent = "Can't pick inside an embedded frame";
	frameBox.appendChild(frameLabel);
	overlay.appendChild(frameBox);
	var marksBox = document.createElement('div');

	overlay.appendChild(marksBox);

	// a page that sets pointer-events: none on everything would hide its own elements from the hit test: our own sheet, more specific, gives them back while picking
	var sheet = null;
	var sheetText = 'html:not(#_m1):not(#_m2), html:not(#_m1):not(#_m2) * { pointer-events: auto !important; }';

	try {
		sheet = new CSSStyleSheet();
		sheet.replaceSync(sheetText);
		document.adoptedStyleSheets = Array.prototype.concat.call(Array.from(document.adoptedStyleSheets), [sheet]);
		st.cleanups.push(function () {
			document.adoptedStyleSheets = Array.from(document.adoptedStyleSheets).filter(function (s) { return s !== sheet; });
		});
	} catch (e) {
		var tag = document.createElement('style');

		tag.textContent = sheetText;
		(document.head || document.documentElement).appendChild(tag);
		st.cleanups.push(function () { tag.remove(); });
	}

	document.documentElement.appendChild(host);
	try {
		host.showPopover();
	} catch (e) {
		stop();

		return JSON.stringify({ ok: false, reason: 'unsupported' });
	}

	st.cleanups.push(function () {
		try {
			if (host.matches(':popover-open')) host.hidePopover();
		} catch (e) {
			/* already closed */
		}
		host.remove();
	});

	// ---- geometry and drawing
	var raf = 0;

	function boxOf(els) {
		var l = Infinity;
		var t = Infinity;
		var r = -Infinity;
		var b = -Infinity;

		for (var i = 0; i < els.length; i++) {
			var rc = els[i].getBoundingClientRect();

			if (rc.width <= 0 && rc.height <= 0) continue;
			l = Math.min(l, rc.left);
			t = Math.min(t, rc.top);
			r = Math.max(r, rc.right);
			b = Math.max(b, rc.bottom);
		}

		return l === Infinity ? null : { left: l, top: t, right: r, bottom: b };
	}

	function place(div, box) {
		div.style.left = Math.round(box.left - 2) + 'px';
		div.style.top = Math.round(box.top - 2) + 'px';
		div.style.width = Math.round(box.right - box.left + 4) + 'px';
		div.style.height = Math.round(box.bottom - box.top + 4) + 'px';
	}

	function speech() {
		var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');

		svg.setAttribute('viewBox', '0 0 16 16');
		svg.setAttribute('width', '14');
		svg.setAttribute('height', '14');
		svg.style.cssText = 'margin-top:6px;fill:#fff';
		var p = document.createElementNS('http://www.w3.org/2000/svg', 'path');

		p.setAttribute('d', 'M2 2h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H7l-3.5 3v-3H2a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z');
		svg.appendChild(p);

		return svg;
	}

	function draw() {
		raf = 0;
		var vh = window.innerHeight;
		var bubbles = [];

		marksBox.textContent = '';
		st.entries.forEach(function (entry, id) {
			var box = boxOf(entry.els);

			if (!box) return;
			var div = document.createElement('div');

			div.className = 'box' + (st.hot === id ? ' hot' : '') + (entry.changed ? ' gone' : '');
			place(div, box);
			marksBox.appendChild(div);

			if (box.bottom > 0 && box.top < vh) bubbles.push({ id: id, top: Math.max(4, Math.min(box.top, vh - 32)), n: entry.card ? entry.n : 0 });
		});

		bubbles.sort(function (a, b) { return a.top - b.top; });
		var floor = -Infinity;

		bubbles.forEach(function (bub) {
			var top = Math.max(bub.top, floor);

			floor = top + 32;
			var button = document.createElement('button');

			button.className = 'b';
			button.type = 'button';
			button.style.top = top + 'px';
			button.style.right = '6px';
			button.setAttribute('aria-label', bub.n ? 'Comment on picked thing ' + bub.n : 'Comment on this pick');
			if (bub.n) button.textContent = String(bub.n);
			else button.appendChild(speech());
			button.addEventListener('click', function (e) {
				if (!e.isTrusted) return;
				e.preventDefault();
				e.stopPropagation();
				say({ type: 'bubble', id: bub.id });
			});
			button.addEventListener('pointerenter', function () {
				if (st.hot !== bub.id) hoverBox.style.display = 'none';
			});
			marksBox.appendChild(button);
		});
	}

	st.draw = function () {
		if (!raf) raf = requestAnimationFrame(draw);
	};
	st.cleanups.push(function () { if (raf) cancelAnimationFrame(raf); });

	// ---- hit testing
	function topElementAt(x, y) {
		var list = document.elementsFromPoint(x, y);

		for (var i = 0; i < list.length; i++) {
			if (list[i] === host) continue;

			var el = list[i];

			// an open shadow root: look inside it
			for (var d = 0; d < 6 && el.shadowRoot; d++) {
				var inner = el.shadowRoot.elementsFromPoint(x, y)[0];

				if (!inner || inner === el) break;
				el = inner;
			}

			return el;
		}

		return null;
	}

	function isFrameTag(el) {
		return el && (el.tagName === 'IFRAME' || el.tagName === 'FRAME' || el.tagName === 'EMBED' || el.tagName === 'OBJECT');
	}

	function blockAtPoint(x, y, altKey) {
		var el = topElementAt(x, y);

		if (!el || isFrameTag(el)) return null;

		return blockOf(el, { alt: altKey });
	}

	// ---- hover
	var moveRaf = 0;
	var last = null;

	function onMove(e) {
		if (!e.isTrusted) return;
		last = { x: e.clientX, y: e.clientY, alt: e.altKey };
		if (moveRaf) return;
		moveRaf = requestAnimationFrame(function () {
			moveRaf = 0;
			if (!last) return;
			var el = topElementAt(last.x, last.y);

			if (isFrameTag(el)) {
				var fr = el.getBoundingClientRect();

				place(frameBox, { left: fr.left, top: fr.top, right: fr.right, bottom: fr.bottom });
				frameBox.style.display = 'flex';
				hoverBox.style.display = 'none';

				return;
			}

			frameBox.style.display = 'none';
			var t0 = performance.now();
			var block = el ? blockOf(el, { alt: last.alt }) : null;
			var box = block ? boxOf(block.els) : null;

			if (!box) {
				hoverBox.style.display = 'none';

				return;
			}

			place(hoverBox, box);
			hoverBox.style.display = 'block';
			st.hoverMs = performance.now() - t0;
		});
	}

	// ---- picks
	function dropPending(say_) {
		var id = st.pendingId;

		if (!id) return;
		var entry = st.entries.get(id);

		st.pendingId = null;
		if (entry) {
			entry.mo.disconnect();
			st.entries.delete(id);
		}
		st.draw();
		if (say_) say({ type: 'drop', id: id });
	}

	st.dropPending = dropPending;

	function recheck(entry) {
		if (entry.changed) return;
		var gone = false;

		entry.els = entry.els.map(function (el, i) {
			if (el.isConnected) return el;
			var back = i === 0 ? resolve(entry.loc) : null;

			if (!back) gone = true;

			return back || el;
		});

		if (gone || fnv1a(textOf(entry.els)) !== entry.loc.hash) {
			entry.changed = true;
			say({ type: 'changed', id: entry.id });
		}

		st.draw();
	}

	function watch(entry) {
		var timer = 0;

		entry.mo = new MutationObserver(function () {
			if (timer) return;
			timer = setTimeout(function () {
				timer = 0;
				if (st.entries.get(entry.id) === entry) recheck(entry);
			}, 250);
		});
		entry.els.forEach(function (el) {
			entry.mo.observe(el, { attributes: true, characterData: true, childList: true, subtree: true });
		});
		// the element itself leaving the page is seen on its parent
		var parent = entry.els[0].parentNode;

		if (parent && parent.nodeType === 1) entry.mo.observe(parent, { childList: true });
	}

	function sameBlock(a, b) {
		return a.els.length === b.els.length && a.els.every(function (el, i) { return el === b.els[i]; });
	}

	function onPick(e) {
		if (!e.isTrusted || e.button !== 0) return;
		e.preventDefault();
		e.stopPropagation();
		var block = blockAtPoint(e.clientX, e.clientY, e.altKey);

		if (!block) return;

		var pending = st.pendingId ? st.entries.get(st.pendingId) : null;
		var blocks;

		if (pending && e.shiftKey) {
			// one more block in the same pick; a second click on one it has takes it out again
			var at = pending.blocks.findIndex(function (b) { return sameBlock(b, block); });

			blocks = pending.blocks.slice();
			if (at >= 0) blocks.splice(at, 1);
			else if (blocks.length < MAX_BLOCKS) blocks.push(block);
		} else if (pending && pending.blocks.length === 1 && sameBlock(pending.blocks[0], block)) {
			blocks = [];
		} else {
			blocks = [block];
		}

		var id = pending ? pending.id : st.nonce + '-' + ++st.seq;

		if (!blocks.length) {
			dropPending(true);

			return;
		}

		if (pending) {
			pending.mo.disconnect();
			st.entries.delete(id);
		}

		var words = blocks.map(function (b) { return { kind: b.kind, text: textOf(b.els), loc: locatorOf(b), els: b.els }; });

		if (!words.some(function (w) { return w.text || w.kind === 'image'; })) {
			if (pending) st.entries.set(id, pending), watch(pending);

			return;
		}

		var entry = { id: id, blocks: blocks, els: [].concat.apply([], blocks.map(function (b) { return b.els; })), loc: words[0].loc, card: false, n: 0, changed: false, mo: null };

		st.entries.set(id, entry);
		st.pendingId = id;
		watch(entry);
		st.draw();
		say({
			type: 'pick', id: id, add: Boolean(e.shiftKey), heading: headingPath(blocks[0].els[0]),
			blocks: words.map(function (w) { return { kind: w.kind, text: w.text, locator: w.loc }; })
		});
	}

	function swallow(e) {
		if (!e.isTrusted) return;
		e.preventDefault();
		e.stopPropagation();
	}

	function canScroll(el, dx, dy) {
		var cs = getComputedStyle(el);
		var y = /(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight && ((dy < 0 && el.scrollTop > 0) || (dy > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 1));
		var x = /(auto|scroll)/.test(cs.overflowX) && el.scrollWidth > el.clientWidth && ((dx < 0 && el.scrollLeft > 0) || (dx > 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 1));

		return x || y;
	}

	// the wheel goes to the scrollable box under the pointer; the page itself scrolls by the browser's own default
	function onWheel(e) {
		if (!e.isTrusted) return;
		var el = topElementAt(e.clientX, e.clientY);

		for (var i = 0; el && i < 40; i++, el = parentOf(el)) {
			if (el === document.documentElement || el === document.body) return;

			if (canScroll(el, e.deltaX, e.deltaY)) {
				e.preventDefault();
				el.scrollBy({ left: e.deltaX, top: e.deltaY });

				return;
			}
		}
	}

	function onKey(e) {
		if (!e.isTrusted) return;
		if (e.key !== 'Escape') return;
		e.preventDefault();

		if (st.pendingId) dropPending(true);
		else say({ type: 'exit' });
	}

	overlay.addEventListener('pointermove', onMove);
	overlay.addEventListener('mousemove', onMove);
	overlay.addEventListener('click', onPick);
	['pointerdown', 'mousedown', 'mouseup', 'pointerup', 'dblclick', 'contextmenu', 'auxclick', 'dragstart', 'selectstart', 'touchstart', 'touchend'].forEach(function (name) {
		overlay.addEventListener(name, swallow);
	});
	overlay.addEventListener('wheel', onWheel, { passive: false });
	window.addEventListener('keydown', onKey, true);
	st.cleanups.push(function () { window.removeEventListener('keydown', onKey, true); });

	// ---- keep the marks where the blocks are
	var redraw = function () { st.draw(); };

	window.addEventListener('scroll', redraw, true);
	window.addEventListener('resize', redraw);
	st.cleanups.push(function () {
		window.removeEventListener('scroll', redraw, true);
		window.removeEventListener('resize', redraw);
	});
	var ro = typeof ResizeObserver === 'function' ? new ResizeObserver(redraw) : null;

	if (ro) {
		ro.observe(document.documentElement);
		st.cleanups.push(function () { ro.disconnect(); });
	}

	// ---- stay on top: a page that removes, hides or covers the layer gets it back; three times in 10 s ends pick mode
	var cycles = [];

	function trouble(kind) {
		var now = Date.now();

		st.removals = st.removals.filter(function (t) { return now - t < 10000; });

		if (kind === 'removed') {
			st.removals.push(now);

			if (st.removals.length >= 3) {
				say({ type: 'ended', why: 'removed' });
				stop();

				return false;
			}
		}

		return true;
	}

	function reshow() {
		st.ignoreToggle = Date.now() + 150; // our own hide and show below must not count as the page's doing
		force();
		if (!host.isConnected) document.documentElement.appendChild(host);

		try {
			if (host.matches(':popover-open')) host.hidePopover();
			host.showPopover();
		} catch (e) {
			/* cannot be shown now */
		}
	}

	var guard = new MutationObserver(function () {
		if (!host.isConnected) {
			if (trouble('removed')) reshow();

			return;
		}

		var bad = Object.keys(forced).some(function (k) { return k !== 'all' && (host.style.getPropertyValue(k) !== expected[k] || host.style.getPropertyPriority(k) !== 'important'); }) || host.getAttribute('popover') !== 'manual';

		if (bad && trouble('removed')) reshow();
	});

	guard.observe(document.documentElement, { childList: true });
	guard.observe(host, { attributes: true, attributeFilter: ['style', 'popover', 'hidden', 'class'] });
	st.cleanups.push(function () { guard.disconnect(); });

	host.addEventListener('toggle', function (e) {
		if (e.newState === 'closed' && S === st && Date.now() > (st.ignoreToggle || 0) && trouble('removed')) reshow();
	});

	// another popover or a dialog opened by the page goes above ours: take the top again (at most 20 times in 10 s)
	function above(e) {
		if (e.target === host || S !== st) return;
		if (e.newState && e.newState !== 'open') return;
		var now = Date.now();

		cycles = cycles.filter(function (t) { return now - t < 10000; });
		if (cycles.length >= 20) return;
		cycles.push(now);
		reshow();
	}

	document.addEventListener('toggle', above, true);
	var dialogs = new MutationObserver(function () { above({ target: null }); });

	dialogs.observe(document.documentElement, { attributes: true, attributeFilter: ['open'], subtree: true });
	st.cleanups.push(function () {
		document.removeEventListener('toggle', above, true);
		dialogs.disconnect();
	});

	return JSON.stringify({ ok: true });
}
