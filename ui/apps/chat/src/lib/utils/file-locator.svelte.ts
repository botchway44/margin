/**
 * The row of the file tab on screen when the Recent list does not hold it (older than its 60 newest, or deeper): looked up in the file's own folder, once when the tab comes on
 * screen (not on every refresh). A newer ask wins, so a slow answer for a tab the person already left (X, then Y, then X again) is dropped; a lookup the store did not
 * answer is `failed`, and the view offers Retry.
 */
import type { ChatFile } from '#lib/services/chat-files.service.ts';
import { locateAnyFile } from '#lib/services/chat-roots.service.ts';

export class FileLocator {
	/** the file is in a folder that is not attached to the chat any more (the view says so, not "the file is gone") */
	detached = $state(false);
	failed = $state(false);
	/** the tab the answer is for */
	path = $state<string | null>(null);
	/** the file's row, or null when the file or its folder is gone; undefined until it came */
	row = $state<ChatFile | null | undefined>(undefined);

	private reads = 0;

	async find(path: string): Promise<void> {
		const read = ++this.reads;

		if (this.path !== path) {
			this.path = path;
			this.row = undefined;
			this.detached = false;
		}

		this.failed = false;

		const found = await locateAnyFile(path);

		if (read !== this.reads) return; // an older ask that answers late

		this.detached = found === 'detached';

		if (found === undefined) this.failed = true;
		else this.row = found === 'detached' ? null : found;
	}

	/** the tab went away: an answer still on its way is dropped */
	forget(): void {
		this.reads++;
		this.path = null;
		this.row = undefined;
		this.failed = false;
		this.detached = false;
	}
}
