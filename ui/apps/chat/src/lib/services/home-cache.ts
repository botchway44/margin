/**
 * The last Home snapshot read in this window, shared by every screen that reads Home (Home, the new-chat greeting and recent
 * activity, the side panel). The next screen to open starts from it, so it shows real content at once and refreshes quietly:
 * a skeleton is for the FIRST load only, never again each time a page is opened.
 */
import { type HomeSnapshot, loadHome } from './home.service';

let last: HomeSnapshot | null = null;

/** What Home last read, or null before the first answer of this window. */
export function lastHome(): HomeSnapshot | null {
	return last;
}

/** Reads Home and remembers it. A snapshot with the store down is not remembered as good content (it would hide the skeleton and the error). */
export async function loadHomeCached(): Promise<HomeSnapshot> {
	const snapshot = await loadHome();

	if (snapshot.store) last = snapshot;

	return snapshot;
}
