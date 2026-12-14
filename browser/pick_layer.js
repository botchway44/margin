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
// an input, textarea, select or contenteditable value. A link gives its words and its host. An image gives its alt. The layer listens to NOTHING the page can
// fake: the desktop app takes the mouse and Escape in the browser process (before-mouse-event, before-input-event: the page's own listeners get none of them) and
// tells the layer where the pointer is (`hover`), where a real click ended (`click`) and that Escape was pressed (`escape`). A page's own click() or dispatchEvent
// reaches no code here. No text field is ever drawn: the comment is typed in Margin's own bar, not in the page (a key typed in a page's renderer is seen by its listeners).
//   hover    arg { x, y, alt }          outline the block under the pointer
//   click    arg { x, y, shift, alt }   pick it (or press the bubble under the pointer)
//   escape                              drop the pending pick, or ask to leave pick mode
function (action, arg) {
	'use strict';

	var WORD_CAP = 4000; // one pick's words, in characters
	var NODE_CAP = 5000; // nodes one text walk or heading search looks at
	var WHOLE_NODE_CAP = 40000;
	var CLIMB = 12;
	var MAX_BLOCKS = 20;
	var SKIP_TAGS = { SCRIPT: 1, STYLE: 1, TEMPLATE: 1, NOSCRIPT: 1, HEAD: 1, META: 1, LINK: 1, TITLE: 1, INPUT: 1, TEXTAREA: 1, SELECT: 1, OPTION: 1, OPTGROUP: 1, DATALIST: 1, IFRAME: 1, FRAME: 1, OBJECT: 1, EMBED: 1, CANVAS: 1, VIDEO: 1, AUDIO: 1, MATH: 1 };
	var INLINE_DISPLAY = { inline: 1, 'inline-block': 1, 'inline-flex': 1, 'inline-grid': 1, 'inline-table': 1, contents: 1, ruby: 1 };
	var STOP_TAGS = { BODY: 1, HTML: 1, TABLE: 1, TBODY: 1, THEAD: 1, TFOOT: 1, TR_GROUP: 1, UL: 1, OL: 1, DL: 1, FORM: 1, MAIN: 1, NAV: 1, HEADER: 1, FOOTER: 1 };
	var G = globalThis;
	var host = null; // the layer's own host element (none while only the helpers are used)
	var KEY = '__marginPick';

	// ------------------------------------------------------------------ pure helpers

	/** Invisible and direction-changing characters out; every run of spaces one space. */
	function tidy(s) {
		// the same list the app uses (utils/pins-block.ts INVISIBLE), so what the preview shows is what is sent
		return String(s).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\u034f\u115f\u1160\u2800\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff9-\ufffb\u{1d173}-\u{1d17a}\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}]/gu, '').replace(/\s+/g, ' ');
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

	// ---- what a person can SEE. Best effort, said plainly in docs/SECURITY.md ("What this does NOT catch"): the checks below catch the cheap tricks and are the
	// LAST line of defence but one: the words are shown in the pick bar before the card is made, shown in full on the card in the chat, fenced and untrusted.

	function tagOf(el) {
		return String(el.tagName || '').toUpperCase();
	}

	var colorCtx = null;
	var colorMemo = Object.create(null);

	/** Any CSS colour (rgb, hsl, lab, oklch, color(display-p3 ...), keywords) as sRGB { r, g, b, a } through a 1x1 canvas; null when it cannot be read. */
	function parseColor(str) {
		str = String(str || '').trim();

		if (!str) return null;
		if (str in colorMemo) return colorMemo[str];
		var out = null;

		try {
			if (!colorCtx) colorCtx = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
			colorCtx.clearRect(0, 0, 1, 1);
			colorCtx.fillStyle = '#010203';
			colorCtx.fillStyle = str;

			// a colour the canvas cannot read leaves the sentinel behind
			if (colorCtx.fillStyle !== '#010203' || /^(#010203|rgb\(1,\s*2,\s*3\))$/i.test(str)) {
				colorCtx.fillRect(0, 0, 1, 1);
				var d = colorCtx.getImageData(0, 0, 1, 1).data;

				out = { a: d[3] / 255, b: d[2], g: d[1], r: d[0] };
			}
		} catch (e) {
			out = null;
		}

		colorMemo[str] = out;

		return out;
	}

	function px(v) {
		var n = parseFloat(v);

		return isFinite(n) ? n : 0;
	}

	function intersect(a, b) {
		if (!a) return b;
		var l = Math.max(a.left, b.left);
		var t = Math.max(a.top, b.top);
		var r = Math.min(a.right, b.right);
		var bo = Math.min(a.bottom, b.bottom);

		return { bottom: Math.max(t, bo), left: l, right: Math.max(l, r), top: t };
	}

	/** `clip-path` shapes that leave nothing: an inset that covers the box, a circle or ellipse of no radius, a polygon with no area. */
	function clipPathHidesAll(cp, rect) {
		cp = String(cp || '').trim();

		if (!cp || cp === 'none') return false;
		var m = /^inset\(\s*([^)]*?)\s*(?:round[^)]*)?\)$/.exec(cp);

		if (m) {
			var v = m[1].split(/\s+/).filter(Boolean);

			if (!v.length || v.length > 4) return false;
			var amount = function (x, whole) {
				var n = parseFloat(x);

				if (!isFinite(n)) return 0;

				return /%$/.test(x) ? whole * n / 100 : n;
			};
			var top = amount(v[0], rect.height);
			var right = amount(v[1] || v[0], rect.width);
			var bottom = amount(v[2] || v[0], rect.height);
			var left = amount(v[3] || v[1] || v[0], rect.width);

			return top + bottom >= rect.height || left + right >= rect.width;
		}

		m = /^(?:circle|ellipse)\(\s*([^)]*)\)/.exec(cp);

		if (m) {
			var radii = m[1].split(/\s+at\s+/)[0].trim().split(/\s+/).filter(Boolean);

			return radii.length > 0 && radii.every(function (x) { return isFinite(parseFloat(x)) && Math.abs(parseFloat(x)) <= 0.5; });
		}

		m = /^polygon\(\s*(?:(?:nonzero|evenodd)\s*,\s*)?([^)]*)\)/.exec(cp);

		if (m) {
			var pts = m[1].split(',').map(function (p) {
				var xy = p.trim().split(/\s+/);
				var at = function (x, whole) { return /%$/.test(x) ? whole * parseFloat(x) / 100 : parseFloat(x); };

				return [at(xy[0], rect.width), at(xy[1], rect.height)];
			});
			var area = 0;

			for (var i = 0; i < pts.length; i++) {
				var a = pts[i];
				var b = pts[(i + 1) % pts.length];

				area += a[0] * b[1] - b[0] * a[1];
			}

			return !isFinite(area) || Math.abs(area / 2) < 1;
		}

		return false;
	}

	/** `clip: rect(t r b l)`: the box that stays visible, in the page, or null when the property is not a rect. */
	function clipRect(cs, r) {
		var m = /^rect\(\s*([^)]*)\)$/.exec(String(cs.clip || '').trim());

		if (!m) return null;
		var v = m[1].split(/[\s,]+/).filter(Boolean).map(function (x) { return x === 'auto' ? NaN : parseFloat(x); });

		if (v.length !== 4) return null;

		return { bottom: isNaN(v[2]) ? r.bottom : r.top + v[2], left: isNaN(v[3]) ? r.left : r.left + v[3], right: isNaN(v[1]) ? r.right : r.left + v[1], top: isNaN(v[0]) ? r.top : r.top + v[0] };
	}

	var darkScheme = false;

	/** Whether an element makes a layer of its own (it paints above ordinary in-flow content, in z-index order). */
	function layered(cs) {
		return cs.position !== 'static' || cs.zIndex !== 'auto' || cs.transform !== 'none' || Number(cs.opacity) < 1 || (cs.filter && cs.filter !== 'none') || (cs.backdropFilter && cs.backdropFilter !== 'none') || cs.isolation === 'isolate' || cs.mixBlendMode !== 'normal';
	}

	function zOf(cs) {
		var z = parseInt(cs.zIndex, 10);

		return isNaN(z) ? 0 : z;
	}

	/**
	 * The look of one ELEMENT given its parent's: null when the element and everything in it is something a person cannot see; otherwise the state its children
	 * inherit (opacity so far, the box that clips them, the background behind them).
	 */
	function elementState(el, cs, parent) {
		if (el.hasAttribute && (el.hasAttribute('hidden') || String(el.getAttribute('aria-hidden') || '').toLowerCase() === 'true')) return null;
		if (el.isContentEditable) return null;
		if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return null;
		if (cs.contentVisibility === 'hidden') return null;
		var op = parent.op * Number(cs.opacity);
		var f = /opacity\(\s*([\d.]+)(%?)\s*\)/.exec(cs.filter || '');

		if (f) op *= f[2] ? Number(f[1]) / 100 : Number(f[1]);
		if (op < 0.1) return null;
		var blur = /blur\(\s*([\d.]+)px\s*\)/.exec(cs.filter || '');

		if (blur && Number(blur[1]) >= 6) return null;
		var tag = tagOf(el);
		var edge = tag === 'BODY' || tag === 'HTML';
		var clip = parent.clip;
		var r = null;

		if (edge) {
			// the viewport takes the page's overflow: an unscrollable axis shows only what is in the window
			var hx = cs.overflowX === 'hidden' || cs.overflowX === 'clip';
			var hy = cs.overflowY === 'hidden' || cs.overflowY === 'clip';

			if (hx || hy) clip = intersect(clip, { bottom: hy ? window.innerHeight : Infinity, left: hx ? 0 : -Infinity, right: hx ? window.innerWidth : Infinity, top: hy ? 0 : -Infinity });
		} else if (cs.display !== 'contents') {
			r = el.getBoundingClientRect();

			// a "screen-reader only" box: 1px or less and clipped
			if ((r.width <= 1 || r.height <= 1) && (cs.overflow !== 'visible' || (cs.clip && cs.clip !== 'auto') || (cs.clipPath && cs.clipPath !== 'none'))) return null;
			if (clipPathHidesAll(cs.clipPath, r)) return null;
			var cr = clipRect(cs, r);

			if (cr) {
				if (cr.right - cr.left <= 1 || cr.bottom - cr.top <= 1) return null;
				clip = intersect(cs.position === 'fixed' ? null : clip, cr);
			}

			// a fixed box is only ever where the window is
			if (cs.position === 'fixed') clip = intersect(cr ? clip : null, { bottom: window.innerHeight, left: 0, right: window.innerWidth, top: 0 });
			if ((cs.overflowX !== 'visible' || cs.overflowY !== 'visible') && !(el instanceof SVGElement)) clip = intersect(clip, { bottom: r.bottom, left: r.left, right: r.right, top: r.top });
		}

		var bg = parent.bg;
		var bgc = parseColor(cs.backgroundColor);

		if (cs.backgroundImage && cs.backgroundImage !== 'none') bg = 'unknown';
		else if (bgc && bgc.a >= 0.9) bg = bgc;

		return { bg: bg, clip: clip, cs: cs, op: op };
	}

	/** The state of the parent of `el`, from the page down (null when something above it hides it). */
	function parentState(el) {
		var chain = [];

		for (var n = parentOf(el); n && n.nodeType === 1 && chain.length < 80; n = parentOf(n)) chain.push(n);
		var st = { bg: null, clip: null, cs: null, op: 1 };

		darkScheme = /dark/.test(getComputedStyle(document.documentElement).colorScheme || '');

		for (var i = chain.length - 1; i >= 0; i--) {
			st = elementState(chain[i], getComputedStyle(chain[i]), st);

			if (!st) return null;
		}

		return st;
	}

	/** Whether the words of this text piece are drawn so that a person could read them: its ink, its size, its spacing and the background it sits on. */
	function pieceReadable(parent, st) {
		var cs = st.cs;

		if (!cs) return true;
		var svg = parent instanceof SVGElement;
		var size = parseFloat(cs.fontSize);

		if (size < 4 && !svg) return false;
		if (px(cs.letterSpacing) < -0.5 * (size || 16)) return false;
		if (/text/.test(cs.webkitBackgroundClip || cs.backgroundClip || '')) return true; // gradient text: the ink is the background
		var ink;

		if (svg) {
			if (cs.fill === 'none') return false;
			if (/^url\(/.test(cs.fill)) return true;
			ink = parseColor(cs.fill);
		} else {
			ink = parseColor(cs.getPropertyValue('-webkit-text-fill-color') || cs.color); // the fill is what is drawn; it follows `color` unless it was set
		}

		if (!ink) return false; // a colour that cannot be read is not trusted
		if (ink.a * st.op < 0.1) return false;
		var paper = st.bg === 'unknown' ? null : st.bg || (darkScheme ? null : { b: 255, g: 255, r: 255 });

		if (paper && Math.abs(ink.r - paper.r) + Math.abs(ink.g - paper.g) + Math.abs(ink.b - paper.b) < 24) return false;

		return true;
	}

	/**
	 * EVERY box of a text run (one for each line) must be drawn: on the page, inside every clipping ancestor, big enough to read and not absurdly far to the right.
	 * Gives the boxes, or null when any one of them fails (the run is dropped whole: words that are only partly shown are not sent).
	 */
	function pieceRects(node, st) {
		var range = document.createRange();

		range.selectNodeContents(node);
		var rects = range.getClientRects();
		var far = Math.max(4 * window.innerWidth, 5000);
		var out = [];

		for (var i = 0; i < rects.length && i < 400; i++) {
			var r = rects[i];

			if (r.width <= 0 && r.height <= 0) continue;
			if (r.width < 1) {
				if (r.height < 4) return null;
				continue; // a collapsed space at a line break
			}

			if (r.height < 4) return null;
			var d = docRect(r);

			if (d.right <= 0 || d.bottom <= 0 || d.left > far) return null;

			if (st.clip) {
				var x = intersect(st.clip, r);

				if ((x.right - x.left) * (x.bottom - x.top) / Math.max(1, r.width * r.height) < 0.9) return null;
			}

			out.push(r);
		}

		return out.length ? out : null;
	}

	// ---- covered words. Nothing in the page is touched: the stacking order is worked out from computed styles, so no page code (a style observer, a custom
	// element) can run in the middle of a read and no page rule can switch the check off.

	var scope = null;
	var SCAN_CAP = 400000;

	function opaque(c) {
		return Boolean(c) && c.a >= 0.8;
	}

	function whole(r) {
		return { bottom: r.bottom, left: r.left, right: r.right, top: r.top };
	}

	/** The parts of the page this box paints over with something opaque (its background, borders, inset shadow, a ring from a big outline or shadow). */
	function paintRegions(cs, r) {
		var out = [];
		var bg = parseColor(cs.backgroundColor);

		if (!bg || bg.a >= 0.8 || (cs.backgroundImage && cs.backgroundImage !== 'none') || (cs.backdropFilter && cs.backdropFilter !== 'none') || (cs.webkitBackdropFilter && cs.webkitBackdropFilter !== 'none')) out.push(whole(r));

		['Top', 'Right', 'Bottom', 'Left'].forEach(function (side) {
			var w = px(cs['border' + side + 'Width']);
			var style = cs['border' + side + 'Style'];

			if (w <= 0 || style === 'none' || style === 'hidden' || !opaque(parseColor(cs['border' + side + 'Color']))) return;
			var strip = whole(r);

			if (side === 'Top') strip.bottom = r.top + w;
			else if (side === 'Bottom') strip.top = r.bottom - w;
			else if (side === 'Left') strip.right = r.left + w;
			else strip.left = r.right - w;
			out.push(strip);
		});

		var shadows = String(cs.boxShadow || '');

		if (shadows && shadows !== 'none') {
			shadows.split(/,(?![^(]*\))/).forEach(function (item) {
				var inset = /\binset\b/.test(item);
				var nums = (item.match(/-?[\d.]+px/g) || []).map(parseFloat);
				var colour = parseColor(item.replace(/\binset\b/g, '').replace(/-?[\d.]+px/g, '').trim());
				var blurPx = nums[2] || 0;
				var spread = nums[3] || 0;

				if (!opaque(colour)) return;

				if (inset) {
					if (spread + blurPx / 2 >= Math.min(r.right - r.left, r.bottom - r.top) / 2) out.push(whole(r));
				} else if (spread > 0) {
					var e = spread + Math.max(Math.abs(nums[0] || 0), Math.abs(nums[1] || 0));

					out.push({ bottom: r.bottom + e, hole: whole(r), left: r.left - e, right: r.right + e, top: r.top - e });
				}
			});
		}

		if (cs.outlineStyle !== 'none' && px(cs.outlineWidth) > 0 && opaque(parseColor(cs.outlineColor))) {
			var o = px(cs.outlineWidth) + px(cs.outlineOffset);

			out.push({ bottom: r.bottom + o, hole: whole(r), left: r.left - o, right: r.right + o, top: r.top - o });
		}

		return out;
	}

	/** Every box on the screen that paints over something, found once for a read (light DOM and open shadow roots). Unreadable parts make the whole read fail closed. */
	function scanPainters() {
		var out = [];
		var count = 0;
		var vw = window.innerWidth;
		var vh = window.innerHeight;
		var vp = { bottom: vh, left: 0, right: vw, top: 0 };

		function visit(root, depth) {
			var els = root.querySelectorAll('*');

			for (var i = 0; i < els.length; i++) {
				if (++count > SCAN_CAP) {
					scope.unverified = true;

					return;
				}

				var el = els[i];

				if (el.shadowRoot && depth < 6) visit(el.shadowRoot, depth + 1);
				if (el === host) continue;
				var r = el.getBoundingClientRect();
				var cs = null;

				// a box far off screen paints nothing on screen, unless a big outline or shadow reaches (those are rare: look only when it is near)
				if (r.right < -400 || r.bottom < -400 || r.left > vw + 400 || r.top > vh + 400) continue;
				cs = getComputedStyle(el);
				if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.1) continue;
				var own = tagOf(el) === 'IMG' || tagOf(el) === 'VIDEO' || tagOf(el) === 'CANVAS' || tagOf(el) === 'IFRAME' || tagOf(el) === 'OBJECT' || tagOf(el) === 'EMBED' ? [whole(r)] : paintRegions(cs, r);

				if (own.length) out.push({ el: el, pseudo: null, ph: NaN, pw: NaN, regions: own, ppos: layered(cs), z: zOf(cs) });

				['::before', '::after'].forEach(function (k) {
					var pcs = getComputedStyle(el, k);
					var c = pcs.content;

					if (!c || c === 'none' || c === 'normal' || (pcs.position !== 'absolute' && pcs.position !== 'fixed')) return;
					var regs = paintRegions(pcs, pcs.position === 'fixed' ? vp : r);

					if (regs.length) out.push({ el: el, ph: px(pcs.height) || NaN, pseudo: k === '::after' ? 'after' : 'before', pw: px(pcs.width) || NaN, regions: regs, ppos: true, z: zOf(pcs) });
				});
			}
		}

		visit(document, 0);

		return out;
	}

	function inRegion(g, x, y) {
		if (x < g.left || x > g.right || y < g.top || y > g.bottom) return false;
		var h = g.hole;

		return !(h && x > h.left && x < h.right && y > h.top && y < h.bottom);
	}

	/** The outermost layered element from `el` up to (not including) `stop`: where this branch sits among the layers of the common ancestor. */
	function layerOf(el, stop) {
		var found = null;

		for (var n = el, i = 0; n && n !== stop && n.nodeType === 1 && i < 80; n = parentOf(n), i++) {
			var cs = getComputedStyle(n);

			if (layered(cs)) found = { el: n, z: zOf(cs) };
		}

		return found;
	}

	/** Whether painter `p` is drawn above this text (CSS painting order: layers above in-flow content, then by z-index, then by tree order). */
	function paintsAbove(p, node, ancestors) {
		var textEl = node.parentElement;
		var common = p.el;

		if (!p.pseudo) {
			for (var up = p.el; up && !ancestors.has(up); up = parentOf(up)) common = parentOf(up);

			if (ancestors.has(p.el)) return false; // its own background is under its own words
			common = common && ancestors.has(common) ? common : null;
		}

		if (!common) return true; // no common ancestor that can be found (another tree): fail closed
		var tl = layerOf(textEl, common);
		var pl = p.pseudo ? { el: null, z: p.z } : layerOf(p.el, common);

		if (!pl) return false;
		if (!tl) return pl.z >= 0;
		if (pl.z !== tl.z) return pl.z > tl.z;
		if (p.pseudo) return p.pseudo === 'after';

		return (tl.el.compareDocumentPosition(pl.el) & 4) !== 0;
	}

	/** Whether something is painted over this text run: sampled at five places in each box that is on the screen. */
	function runCovered(node, rects) {
		var vw = window.innerWidth;
		var vh = window.innerHeight;
		var ancestors = null;

		for (var i = 0; i < rects.length && i < 60; i++) {
			var r = rects[i];
			var l = Math.max(0, r.left);
			var rr = Math.min(vw - 1, r.right);
			var t = Math.max(0, r.top);
			var b = Math.min(vh - 1, r.bottom);

			if (rr <= l || b <= t) continue; // not on the screen: it cannot be tested
			if (scope.unverified) return true;
			if (!scope.list) scope.list = scanPainters();
			if (scope.unverified) return true;

			if (!ancestors) {
				ancestors = new Set();

				for (var a = node.parentElement, k = 0; a && k < 200; a = parentOf(a), k++) ancestors.add(a);
			}

			var y = (t + b) / 2;

			for (var s = 0; s < 5; s++) {
				var x = l + (rr - l) * (0.1 + s * 0.2);

				for (var j = 0; j < scope.list.length; j++) {
					var p = scope.list[j];

					if (p.pseudo && ((isFinite(p.pw) && p.pw < 0.5 * (r.right - r.left)) || (isFinite(p.ph) && p.ph < 0.5 * (r.bottom - r.top)))) continue;
					if (!p.regions.some(function (g) { return inRegion(g, x, y); })) continue;
					if (paintsAbove(p, node, ancestors)) return true;
				}
			}
		}

		return false;
	}

	/** Runs `fn` with one scan of what is painted over what, shared by every text run of the read. Reads only. */
	function coverScope(fn) {
		scope = { list: null, unverified: false };

		try {
			return fn();
		} finally {
			scope = null;
		}
	}

	/**
	 * The visible words of some elements, as lines (a new line where a block ends). Iterative (a hostile page can nest 100,000 deep), capped by nodes and characters.
	 * Skips scripts, styles, templates, noscript, every field (input, textarea, select: their VALUES are never read), contenteditable, frames, a closed <details> body,
	 * anything hidden (see elementState, pieceReadable and pieceRects) and, with `cover`, text that something else is painted over. A link adds its host in brackets;
	 * an image adds its alt. Open shadow roots are entered. Gives { text, cut, covered }.
	 */
	function walkText(roots, opts) {
		var charCap = opts.chars;
		var nodeCap = opts.nodes;
		var lines = [];
		var cur = '';
		var total = 0;
		var nodes = 0;
		var covered = 0;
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

		for (var r = roots.length - 1; r >= 0; r--) {
			var root = roots[r];
			var above0 = root.nodeType === 1 ? parentState(root) : { bg: null, clip: null, cs: null, op: 1 };

			if (above0) stack.push({ n: root, st: above0 });
		}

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
				if (item.leave.host) cur += ' (' + item.leave.host + ')';
				if (item.leave.block) flush();
				continue;
			}

			var n = item.n;

			if (n.nodeType === 3) {
				var v = tidy(n.nodeValue);

				if (!v.trim()) {
					if (cur && !/ $/.test(cur)) cur += ' ';
					continue;
				}

				if (!pieceReadable(n.parentElement, item.st)) continue;
				var boxes = pieceRects(n, item.st);

				if (!boxes) continue;

				if (opts.cover && scope && runCovered(n, boxes)) {
					covered++;
					continue;
				}

				cur += v;
				continue;
			}

			if (n.nodeType !== 1 && n.nodeType !== 11) continue;

			if (n.nodeType === 1) {
				var tag = tagOf(n);

				if (SKIP_TAGS[tag]) continue;

				var cs = getComputedStyle(n);
				var st = elementState(n, cs, item.st);

				if (!st) continue;

				if (tag === 'IMG') {
					var alt = tidy(n.getAttribute('alt') || '').trim();

					if (alt) cur += ' ' + alt + ' ';
					continue;
				}

				if (tag === 'BR' || tag === 'HR') {
					flush();
					continue;
				}

				var block = !INLINE_DISPLAY[cs.display];
				var linkHost = '';

				if (tag === 'A') {
					try {
						var u = new URL(n.href);

						if (u.protocol === 'http:' || u.protocol === 'https:') linkHost = u.host;
					} catch (e) {
						linkHost = '';
					}
				}

				if (block) flush();
				stack.push({ leave: { block: block, host: linkHost } });
				var kids = tag === 'SLOT' ? n.assignedNodes({ flatten: true }) : (n.shadowRoot ? n.shadowRoot.childNodes : n.childNodes);
				var closedDetails = tag === 'DETAILS' && !n.open;

				for (var i = kids.length - 1; i >= 0; i--) {
					// a closed <details> shows only its first <summary>
					if (closedDetails && !(kids[i].nodeType === 1 && tagOf(kids[i]) === 'SUMMARY')) continue;
					stack.push({ n: kids[i], st: st });
				}
			} else {
				for (var j = n.childNodes.length - 1; j >= 0; j--) stack.push({ n: n.childNodes[j], st: item.st });
			}
		}

		flush();
		var text = lines.join('\n');

		if (Array.from(text).length > charCap) {
			text = clip(text, charCap);
			cut = true;
		}

		return { covered: covered, cut: cut, text: text };
	}

	function textOf(els) {
		return walkText(els, { chars: WORD_CAP, nodes: NODE_CAP }).text;
	}

	/** The words a pick would send: the visible words, minus any run something else is painted over. */
	function pickText(els) {
		return coverScope(function () {
			var out = walkText(els, { chars: WORD_CAP, cover: true, nodes: NODE_CAP });

			return { covered: out.covered, cut: out.cut, text: out.text };
		});
	}

	function kindOfElement(el, alt) {
		var tag = tagOf(el);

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
			if (STOP_TAGS[tagOf(el)]) break;
			if (SKIP_TAGS[tagOf(el)]) return null;

			if (tagOf(el) === 'A') {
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

	function isFrameTag(el) {
		return el && (el.tagName === 'IFRAME' || el.tagName === 'FRAME' || el.tagName === 'EMBED' || el.tagName === 'OBJECT');
	}

	/** The first block under the point that has words (or is an image): a transparent cover the page lays over its content is looked through. */
	function blockAtPoint(x, y, altKey, words) {
		var list = document.elementsFromPoint(x, y);
		var seen = 0;

		for (var i = 0; i < list.length && seen < 12; i++) {
			if (list[i] === host) continue;
			seen++;
			var el = list[i];

			for (var d = 0; d < 6 && el.shadowRoot; d++) {
				var inner = el.shadowRoot.elementsFromPoint(x, y)[0];

				if (!inner || inner === el) break;
				el = inner;
			}

			if (isFrameTag(el)) return null;
			var block = blockOf(el, { alt: altKey });

			if (block && (!words || block.kind === 'image' || textOf(block.els))) return block;
		}

		return null;
	}

	var H = { blockAtPoint: blockAtPoint, pickText: pickText, blockOf: blockOf, fnv1a: fnv1a, headingPath: headingPath, locatorOf: locatorOf, resolve: resolve, textOf: textOf, tidy: tidy, walkText: walkText };

	if (action === 'helpers') return H;

	if (action === 'whole') {
		var max = Math.max(1, Math.min(WORD_CAP, Number(arg && arg.max) || WORD_CAP));
		var all = coverScope(function () { return walkText([document.body], { chars: max, cover: true, nodes: WHOLE_NODE_CAP }); });

		return JSON.stringify({ text: all.text, cut: all.cut });
	}

	// ------------------------------------------------------------------ the layer

	var S = G[KEY] || null;

	function say(ev) {
		var cur = G[KEY]; // each call of this script has its own `S`: the running layer is the one on the isolated world's global

		if (!cur) return;
		ev.trusted = true; // the layer only says what its own commands (from the desktop app's real input) or its own observers started
		if (cur.waiters.length) cur.waiters.shift()(ev);
		else if (cur.queue.length < 50) cur.queue.push(ev);
	}

	function stop() {
		var s = S;

		if (!s) return;
		S = null;
		delete G[KEY];
		// a pick of this session must never speak into a later one
		if (s.entries) s.entries.forEach(function (entry) { if (entry.mo) entry.mo.disconnect(); });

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
		if (!S) {
			var why = G[KEY + 'End'] || 'stopped';

			delete G[KEY + 'End'];

			return JSON.stringify({ type: 'ended', trusted: true, why: why });
		}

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

	if (action === 'hover' || action === 'click' || action === 'escape') {
		if (!S) return JSON.stringify({ ok: false });
		var a0 = arg || {};

		if (action === 'hover') S.hover(Number(a0.x) || 0, Number(a0.y) || 0, Boolean(a0.alt));
		else if (action === 'click') S.click(Number(a0.x) || 0, Number(a0.y) || 0, Boolean(a0.shift), Boolean(a0.alt));
		else S.escape();

		return JSON.stringify({ ok: true });
	}

	if (action === 'drop') {
		if (S && S.pendingId && (!arg || arg.id === S.pendingId)) S.dropPending(false);

		return JSON.stringify({ ok: true });
	}

	if (action !== 'start') return JSON.stringify({ ok: false, reason: 'unknown' });

	// ---- start
	stop();
	delete G[KEY + 'End'];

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
		height: '100vh', inset: '0', left: '0', margin: '0', 'max-height': 'none', 'max-width': 'none', opacity: '1', outline: '0', overflow: 'hidden', padding: '0', 'pointer-events': 'none',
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
		'.o { position: fixed; inset: 0; overflow: hidden; pointer-events: none; }',
		'.box { position: fixed; box-sizing: border-box; pointer-events: none; border: 1.5px dashed ' + LOOK.mark + '; background: ' + LOOK.fill + '; border-radius: 4px; }',
		'.box.hot { border-style: solid; border-width: 2px; background: ' + LOOK.hotFill + '; }',
		'.box.gone { opacity: 0.45; border-color: ' + LOOK.grey + '; background: transparent; }',
		'.box.hover { background: ' + LOOK.fill + '; }',
		'.box.frame { border-color: ' + LOOK.grey + '; background: rgba(107, 114, 128, 0.1); display: flex; align-items: flex-start; justify-content: center; }',
		'.box.frame span { margin-top: 6px; padding: 2px 8px; border-radius: 9px; background: ' + LOOK.grey + '; color: #fff; font: 600 12px/18px system-ui, sans-serif; }',
		'.b { position: fixed; width: 28px; height: 28px; margin: 0; padding: 0; border: 1px solid #fff; border-radius: 50%; background: ' + LOOK.bubble + '; color: #fff; font: 600 12px/26px system-ui, sans-serif; text-align: center; pointer-events: none; }',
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
		st.bubbleIds = [];
		st.entries.forEach(function (entry, id) {
			var whole = boxOf(entry.els);

			if (!whole) return;

			// one outline for each picked block (a heading's section is one block)
			entry.blocks.forEach(function (b) {
				var box = boxOf(b.els) || b.last; // a block that has gone keeps the place it had, dimmed

				if (!box) return;
				b.last = box;
				var div = document.createElement('div');

				div.className = 'box' + (st.hot === id ? ' hot' : '') + (entry.changed ? ' gone' : '');
				place(div, box);
				marksBox.appendChild(div);
			});

			if (whole.bottom > 0 && whole.top < vh) bubbles.push({ id: id, top: Math.max(4, Math.min(whole.top, vh - 32)), n: entry.card ? entry.n : 0 });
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
			button.setAttribute('data-id', bub.id);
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

	// The mouse never reaches this document: the desktop app takes every mouse event in the browser process (before-mouse-event, so the page's own listeners get
	// none of them) and tells the layer WHERE the pointer is (`hover`) and where a real click happened (`click`). So nothing here listens to the page's events.
	st.hover = function (x, y, alt) {
		var el = topElementAt(x, y);

		if (isFrameTag(el)) {
			var fr = el.getBoundingClientRect();

			place(frameBox, { left: fr.left, top: fr.top, right: fr.right, bottom: fr.bottom });
			frameBox.style.display = 'flex';
			hoverBox.style.display = 'none';

			return;
		}

		frameBox.style.display = 'none';
		var t0 = performance.now();
		var block = blockAtPoint(x, y, alt, false);
		var box = block ? boxOf(block.els) : null;

		if (!box) {
			hoverBox.style.display = 'none';

			return;
		}

		place(hoverBox, box);
		hoverBox.style.display = 'block';
		st.hoverMs = performance.now() - t0;
	};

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

		// the first block follows its element when the page re-rendered it in place (the outline moves to the new one, dimmed because its words differ)
		if (entry.blocks[0] && entry.blocks[0].els.length === 1 && entry.els[0] && entry.blocks[0].els[0] !== entry.els[0] && entry.blocks.length === 1) entry.blocks[0].els = [entry.els[0]];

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

	st.click = function (x, y, shift, alt) {
		// a bubble was pressed (28 px, with the 8 px the person can miss by)
		var bubbles = marksBox.querySelectorAll('.b');

		for (var bi = 0; bi < bubbles.length; bi++) {
			var br = bubbles[bi].getBoundingClientRect();

			if (x >= br.left - 8 && x <= br.right + 8 && y >= br.top - 8 && y <= br.bottom + 8) {
				say({ type: 'bubble', id: bubbles[bi].getAttribute('data-id') });

				return;
			}
		}

		var block = blockAtPoint(x, y, alt, true);

		if (!block) return;

		var pending = st.pendingId ? st.entries.get(st.pendingId) : null;
		var blocks;

		if (pending && shift) {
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

		var coveredCount = 0;
		var words = blocks.map(function (b) {
			var pk = pickText(b.els); // what a person can see there: hidden words and words something else is painted over are left out

			coveredCount += pk.covered;

			return { kind: b.kind, text: pk.text, loc: locatorOf(b), els: b.els };
		});

		if (!words.some(function (w) { return w.text || w.kind === 'image'; })) {
			if (pending) st.entries.set(id, pending), watch(pending);
			if (coveredCount) say({ type: 'note', note: 'covered' });

			return;
		}

		var entry = { id: id, blocks: blocks, els: [].concat.apply([], blocks.map(function (b) { return b.els; })), loc: words[0].loc, card: false, n: 0, changed: false, mo: null };

		st.entries.set(id, entry);
		st.pendingId = id;
		watch(entry);
		st.draw();
		say({
			type: 'pick', id: id, add: Boolean(shift), heading: headingPath(blocks[0].els[0]),
			blocks: words.map(function (w) { return { kind: w.kind, text: w.text, locator: w.loc }; })
		});
	};

	st.escape = function () {
		if (st.pendingId) dropPending(true);
		else say({ type: 'exit' });
	};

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
				G[KEY + 'End'] = 'removed'; // kept for the next `next` (the person's side may not be waiting at this moment)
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
		if (e.newState === 'closed' && G[KEY] === st && Date.now() > (st.ignoreToggle || 0) && trouble('removed')) reshow();
	});

	// another popover or a dialog opened by the page goes above ours: take the top again (at most 20 times in 10 s)
	function above(e) {
		if (e.target === host || G[KEY] !== st) return;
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
