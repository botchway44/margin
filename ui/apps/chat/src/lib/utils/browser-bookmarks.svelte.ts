import { appStorage } from '#lib/services/app-storage.ts';

export interface Bookmark {
	title: string;
	url: string;
}

const KEY = 'Margin.bookmarks';

function read(): Bookmark[] {
	try {
		const value: unknown = JSON.parse(appStorage.getItem(KEY) ?? '[]');

		return Array.isArray(value) ? value.flatMap((b) => (typeof b === 'object' && b !== null && 'url' in b && typeof b.url === 'string' ? [{ title: 'title' in b && typeof b.title === 'string' ? b.title : b.url, url: b.url }] : [])) : [];
	} catch {
		return [];
	}
}

/** The live browser's bookmarks: the list in the app's storage, the star in the address box and the list in More. */
export class Bookmarks {
	list = $state<Bookmark[]>(read());

	has(url: string | undefined): boolean {
		return url !== undefined && this.list.some((b) => b.url === url);
	}

	remove(url: string) {
		this.save(this.list.filter((b) => b.url !== url));
	}

	/** The star: keep the page, or let it go when it is kept already. */
	toggle(page: { title: string; url: string }) {
		if (this.has(page.url)) this.remove(page.url);
		else this.save([...this.list, { title: page.title || page.url, url: page.url }]);
	}

	private save(next: Bookmark[]) {
		this.list = next;
		appStorage.setItem(KEY, JSON.stringify(next));
	}
}
