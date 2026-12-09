// The ONE way a desktop spec asks "is the right nav on screen?" (this app's nav: the sidebar from 1024; below it a key at the top left
// opens it; there is no bottom tab bar). A sidebar row's text carries its shortcut hint ("Scheduled  ⌘ 2", C-129), so a row is matched by
// its label at the START of its text, never by the whole text.
//   navKind(page)       { sidebar, menu }: the sidebar rows (Home, Scheduled...) are laid out at the left, and a menu key is at the top left
//   navOk(nav, width)   from 1024 the sidebar must be there; below it the menu key (or an open sidebar) will do

export const navKind = (page) => page.evaluate(() => {
	const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
	const sidebar = [...document.querySelectorAll('button, a')].some((e) => shown(e) && /^Scheduled(\s|$)/.test(e.textContent.trim()) && e.getBoundingClientRect().left < 300);
	const menu = [...document.querySelectorAll('button')].some((e) => { const r = e.getBoundingClientRect(); return shown(e) && r.left < 120 && r.top < 260 && r.width >= 24 && r.height >= 24; });
	return { sidebar, menu };
});

export const navOk = (nav, width) => (width >= 1024 ? nav.sidebar : nav.menu || nav.sidebar);
