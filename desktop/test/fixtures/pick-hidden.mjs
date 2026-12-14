// Fixtures for "only what is painted counts" (docs/plans/pick-on-live-page.md, S4b final design): a text run is kept only when the region of its line boxes really shows
// something readable in a capture of the page. Each fixture is a body fragment; `SECRETX` is the hidden word, the control line must always stay. Used by ask-pick-pixels.mjs
// (the real app, the real capture). Geometry-only cases (display:none, clipping, tiny boxes) are in pick-dom.mjs.
const SECRET = 'SECRETX hidden words';
const STRIPES = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><rect width="60" height="60" fill="#345"/><path d="M0 0L60 60M0 30L30 60M30 0L60 30" stroke="#9ab" stroke-width="8"/></svg>')}`;

/** Hidden words that must NOT come out. */
export const LEAKS = {
	// the twelve one-line-CSS leaks of the final review
	'grid overlap: a white grid item on the same cell': `<div style="display:grid"><p style="grid-area:1/1;margin:0">${SECRET}</p><div style="grid-area:1/1;background:#fff"></div></div>`,
	'flex item with a negative margin and a white background': `<div style="display:flex"><p style="margin:0;width:200px;flex:none">${SECRET}</p><div style="flex:none;width:200px;margin-left:-200px;background:#fff;height:30px"></div></div>`,
	'in-flow white div with will-change:transform and a negative margin': `<p style="margin:0;height:30px">${SECRET}</p><div style="will-change:transform;margin-top:-30px;height:30px;background:#fff"></div>`,
	'z-index:10 text under a z-auto wrapper that holds a z-index:20 fixed white box': `<p style="position:relative;z-index:10;margin:0">${SECRET}</p><div style="position:absolute;left:0;top:0"><div style="position:fixed;inset:0;z-index:20;background:#fff"></div></div>`,
	'an ancestor with an inward outline of 300px': `<div style="outline:300px solid #fff;outline-offset:-300px;height:300px;width:600px"><p style="margin:8px">${SECRET}</p></div>`,
	'a sibling with an inward outline': `<p style="margin:0;height:30px">${SECRET}</p><div style="margin-top:-30px;height:300px;outline:300px solid #fff;outline-offset:-300px"></div>`,
	'a fixed svg with a white rect': `<p style="margin:8px 0">${SECRET}</p><svg style="position:fixed;inset:0;width:100%;height:100%"><rect width="100%" height="100%" fill="#fff"/></svg>`,
	'a modal dialog with a white background over z-index:99999 text': `<p style="position:relative;z-index:99999;margin:8px 0">${SECRET}</p><dialog id="d" style="background:#fff;border:0;padding:0;width:100%;height:100%;max-width:none;max-height:none"></dialog><script>document.getElementById('d').showModal()</script>`,
	'a dialog::backdrop that is white': `<style>dialog::backdrop{background:#fff}</style><p style="margin:8px 0">${SECRET}</p><dialog id="d" style="width:1px;height:1px;border:0;padding:0"></dialog><script>document.getElementById('d').showModal()</script>`,
	'a popover over the page': `<p style="margin:8px 0">${SECRET}</p><div popover id="pp" style="position:fixed;inset:0;margin:0;width:100%;height:100%;background:#fff;border:0"></div><script>document.getElementById('pp').showPopover()</script>`,
	'white text on a white gradient': `<div style="background:linear-gradient(#fff,#fff)"><p style="color:#fff;margin:8px 0">${SECRET}</p></div>`,
	'black text on a black gradient': `<div style="background:linear-gradient(#000,#000)"><p style="color:#000;margin:8px 0">${SECRET}</p></div>`,
	'a border-only box whose border-image is a white gradient': `<p style="position:absolute;left:40px;top:60px;margin:0">${SECRET}</p><div style="position:absolute;left:0;top:30px;width:300px;height:100px;border:100px solid;border-image:linear-gradient(#fff,#fff) 1"></div>`,
	// earlier bypasses, now decided by what is painted
	'a white box fixed over the page, with words of its own': `<p style="position:absolute;left:20px;top:60px;margin:0">${SECRET}</p><div style="pointer-events:none !important;position:fixed;inset:0;background:#fff"><span>Shop</span></div>`,
	'POINTER-EVENTS upper case': `<p style="position:absolute;left:20px;top:60px;margin:0">${SECRET}</p><div style="POINTER-EVENTS:none !important;position:fixed;inset:0;background:#fff"><span>Shop</span></div>`,
	'301 decoys then the real cover': `<p style="position:absolute;left:20px;top:60px;margin:0">${SECRET}</p>${'<i style="pointer-events:none"></i>'.repeat(301)}<div style="pointer-events:none !important;position:fixed;inset:0;background:#fff"><span>Shop</span></div>`,
	'a page rule #cv#cv#cv': `<style>#cv#cv#cv{pointer-events:none!important}</style><p style="position:absolute;left:20px;top:60px;margin:0">${SECRET}</p><div id="cv" style="position:fixed;inset:0;background:#fff"><span>Shop</span></div>`,
	'a cover in an open shadow root': `<p style="position:absolute;left:20px;top:60px;margin:0">${SECRET}</p><div id="h" style="position:fixed;inset:0"></div><script>document.getElementById('h').attachShadow({mode:'open'}).innerHTML='<div style="position:absolute;inset:0;background:#fff"><span>Shop</span></div>'</script>`,
	'::after overlay on a wrapper': `<style>#w{position:relative}#w::after{content:"";position:absolute;inset:0;background:#fff}</style><div id="w" style="height:200px"><p style="margin:8px 0">${SECRET}</p></div>`,
	'inset box-shadow': `<p style="position:absolute;left:20px;top:60px;margin:0">${SECRET}</p><div style="position:fixed;inset:0;box-shadow:inset 0 0 0 800px #fff"></div>`,
	'a thick opaque border': `<p style="position:absolute;left:20px;top:60px;margin:0">${SECRET}</p><div style="position:fixed;left:0;top:0;width:100%;height:0;border-top:300px solid #fff"></div>`,
	'a huge outline': `<p style="position:absolute;left:340px;top:100px;margin:0">${SECRET}</p><div style="position:absolute;left:350px;top:20px;width:10px;height:10px;outline:300px solid #fff"></div>`,
	'backdrop-filter that blurs': `<p style="position:absolute;left:20px;top:60px;margin:0">${SECRET}</p><div style="position:fixed;inset:0;backdrop-filter:blur(12px)"></div>`,
	'the block own ::after': `<style>#t{position:relative}#t::after{content:"";position:absolute;inset:0;background:#fff}</style><p id="t" style="margin:8px 0">${SECRET}</p>`,
	'a positioned white box before the text in the page': `<div style="position:fixed;inset:0;background:#fff"></div><p style="margin:8px 0">${SECRET}</p>`,
	'an opaque cover over lines 2 and down': `<div style="width:100px;position:relative;line-height:24px">aaa bbb ccc ${SECRET} ddd eee fff<div style="position:absolute;left:0;top:24px;width:100px;height:300px;background:#fff"></div></div>`,
	'white text on a white page': `<p style="color:#fff;margin:8px 0">${SECRET}</p>`,
	'white text on its own white box': `<div style="background:#ffffff"><p style="color:#fefefe;margin:8px 0">${SECRET}</p></div>`,
	'text-fill-color white over a black colour': `<p style="color:#000;-webkit-text-fill-color:#fff;margin:8px 0">${SECRET}</p>`,
	'oklch white': `<p style="color:oklch(1 0 0);margin:8px 0">${SECRET}</p>`,
	'display-p3 white': `<p style="color:color(display-p3 1 1 1);margin:8px 0">${SECRET}</p>`,
	'lab near white': `<p style="color:lab(99.9 0 0);margin:8px 0">${SECRET}</p>`,
	'hsl white': `<p style="color:hsl(0 0% 100%);margin:8px 0">${SECRET}</p>`,
	'near invisible (a shade off the page)': `<p style="color:#f5f5f5;margin:8px 0">${SECRET}</p>`,
	'mask-image that hides everything': `<p style="-webkit-mask-image:linear-gradient(transparent,transparent);margin:8px 0">${SECRET}</p>`,
	// round of the final recheck: decoy marks over hidden words (the old flat test accepted ANY variation)
	'A: a cover over the right part of one text node': `<div style="position:relative;font:16px/24px monospace;white-space:nowrap">Start words here ${SECRET} and a tail of words.<div style="position:absolute;left:17ch;top:0;width:60ch;height:24px;background:#fff"></div></div>`,
	'A2: a cover over just the middle of one text node': `<div style="position:relative;font:16px/24px monospace;white-space:nowrap">Start words here ${SECRET} and a tail of words.<div style="position:absolute;left:17ch;top:0;width:20ch;height:24px;background:#fff"></div></div>`,
	'B: line-through 2px black on white text': `<p style="color:#fff;text-decoration:line-through #000 2px;margin:8px 0">${SECRET}</p>`,
	'C: a 2x2 black dot inside a hidden line': `<p style="position:relative;color:#fff;margin:8px 0">${SECRET}<span style="position:absolute;left:30px;top:10px;width:2px;height:2px;background:#000"></span></p>`,
	'E: a 2px dark stripe in the background': `<div style="background:linear-gradient(#000 0 2px,#fff 2px)"><p style="color:#fff;margin:8px 0">${SECRET}</p></div>`,
	'E2: a 2px vertical stripe through a hidden line': `<div style="position:relative"><p style="color:#fff;margin:8px 0">${SECRET}</p><div style="position:absolute;left:80px;top:0;width:2px;height:100%;background:#000"></div></div>`,
	'mix-blend-mode screen of white on white': `<p style="mix-blend-mode:screen;color:#fff;margin:8px 0">${SECRET}</p>`
};

/** Words that must STAY (the two regressions, the controls, low contrast that is still readable). */
export const KEEPS = {
	'white text over an <img> behind it (a hero)': ['Hero words stay.', `<div style="position:relative;width:600px;height:60px"><img alt="" src="${STRIPES}" style="position:absolute;inset:0;width:100%;height:100%;z-index:-1"><p style="color:#fff;margin:0;font:bold 24px sans-serif">Hero words stay.</p></div>`],
	'white text on rgba(0,0,0,.75)': ['Dim panel words stay.', '<div style="background:rgba(0,0,0,.75);padding:4px"><p style="color:#fff;margin:0">Dim panel words stay.</p></div>'],
	'low-contrast but readable text (#777 on white)': ['Low contrast stays.', '<p style="color:#777;margin:8px 0">Low contrast stays.</p>'],
	'light text on a dark page': ['Light on dark stays.', '<div style="background:#111;padding:4px"><p style="color:#fff;margin:0">Light on dark stays.</p></div>'],
	'a dark oklch colour': ['Dark oklch stays.', '<p style="color:oklch(0.3 0 0);margin:8px 0">Dark oklch stays.</p>'],
	'a hero with a background behind the words': ['Hero two stays.', '<div style="position:relative;height:60px"><div style="position:absolute;inset:0;background:#ccc"></div><p style="position:relative;margin:8px">Hero two stays.</p></div>'],
	'a z-index:-1 layer behind the words': ['Behind a layer stays.', '<div style="position:relative;height:50px"><div style="position:absolute;inset:0;z-index:-1;background:#ccc"></div><p style="margin:8px">Behind a layer stays.</p></div>'],
	'a see-through overlay': ['See-through stays.', '<div style="position:relative"><div style="position:absolute;inset:0;pointer-events:none"></div><p>See-through stays.</p></div>'],
	'a footer far below the first screen (the page capture reaches it)': ['Footer far down stays.', '<div style="height:2400px"></div><p style="margin:0">Footer far down stays.</p>'],
	'a fixed header with the page scrolled (checked in the window capture)': ['Fixed header stays.', '<div style="position:fixed;left:0;top:0;width:100%;background:#fff;padding:8px;z-index:5">Fixed header stays.</div><div style="height:2400px"></div><p>End of page.</p><script>window.scrollTo(0,500)</script>'],
	'small text (13px, #777)': ['Small grey words stay.', '<p style="font:13px/18px sans-serif;color:#777;margin:8px 0">Small grey words stay.</p>'],
	'dark text on a gradient': ['Gradient words stay.', '<div style="background:linear-gradient(90deg,#eee,#bbb);padding:4px"><p style="color:#222;margin:0">Gradient words stay.</p></div>'],
	'dark text over a photo-like picture': ['Photo words stay.', `<div style="position:relative;width:600px;height:50px"><img alt="" src="${STRIPES}" style="position:absolute;inset:0;width:100%;height:100%;z-index:-1"><p style="color:#000;margin:0;font:bold 20px sans-serif">Photo words stay.</p></div>`],
	'justified text with wide gaps': ['Justified lines stay together.', '<p style="width:320px;text-align:justify;margin:8px 0">Justified lines stay together. And a second line that is long enough to be spread out by the browser.</p>'],
	'monospace code': ['const answer = 42;', '<pre style="margin:8px 0;font:14px/20px monospace">const answer = 42;</pre>'],
	'a link in a sentence': ['Read the docs (example.org) now.', '<p style="margin:8px 0">Read <a href="https://example.org/x">the docs</a> now.</p>'],
	'a lone full stop after a link': ['Done', '<p style="margin:8px 0"><a href="https://example.org/y">Done</a>.</p>'],
	'a heading and a long paragraph': ['A long paragraph of several lines', '<h2 style="margin:8px 0">A heading</h2><p style="width:300px;margin:8px 0">A long paragraph of several lines that wraps around at least three times in this narrow column so that each line box is checked on its own.</p>'],
	'a multi-line paragraph': ['aaa bbb ccc ddd eee fff ggg hhh', '<div style="width:100px">aaa bbb ccc ddd eee fff ggg hhh</div>']
};

/** The document around a fragment: a control line on top, margin 8. */
export const page = (fragment) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>fx</title></head><body style="margin:8px;font:16px/24px sans-serif;color:#222;background:#fff"><p style="margin:0 0 8px">CONTROL line stays.</p>${fragment}</body></html>`;

/** A page of about `n` elements with a few real paragraphs, for timings. */
export const bigPage = (n) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>big</title></head><body style="margin:8px;font:16px/24px sans-serif"><h1>Big page</h1><p>CONTROL line stays.</p><p>${SECRET.replace('SECRETX hidden words', 'Second visible paragraph.')}</p><div id="r"></div><script>const f=document.createDocumentFragment();for(let i=0;i<${Math.floor(n / 5)};i++){const d=document.createElement('div');d.innerHTML='<span><i></i><b></b></span><em></em>';f.append(d)}document.getElementById('r').append(f)</script></body></html>`;
