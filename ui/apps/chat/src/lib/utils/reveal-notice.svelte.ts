/** The one line under a Files header when Show in Finder failed ("That file is not there any more."), and a count that tells the lists to read again. Kept apart from the buttons so any row, the path bar and the open file share it. */
import { revealInFinder } from '#lib/services/reveal.service.ts';

const SHOWN_MS = 6000;

class RevealNotice {
	/** one more after each failure: the Files lists read again when it changes (the file is probably gone) */
	failures = $state(0);
	message = $state('');
	private timer: ReturnType<typeof setTimeout> | undefined;

	clear(): void {
		clearTimeout(this.timer);
		this.message = '';
	}

	/** Reveals `open` (`@chat/<id>/<rel>`); a failure is said in one line and makes the lists read again. */
	async show(open: string): Promise<void> {
		this.clear();

		const error = await revealInFinder(open);

		if (error === null) return;

		this.message = error;
		this.failures += 1;
		this.timer = setTimeout(() => this.clear(), SHOWN_MS);
	}
}

export const revealNotice = new RevealNotice();
