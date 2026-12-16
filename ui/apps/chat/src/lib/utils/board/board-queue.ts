/**
 * One line per chat for everything that reads and then writes the chat's board: the model's tool calls on the saved file, the opening of the board (it reads the file),
 * and the closing of it (it saves). Two of them never overlap, so none writes over what another just did (a call arriving while the board is closing waits for the
 * last save and then reads it; a call arriving while the board opens waits until the board is the one that is open).
 * A call that is only WAITING can be given up (`signal`, the Stop button): it never runs and the ones behind it carry on.
 */
const tails = new Map<string, Promise<void>>();
const stopped = (): DOMException => new DOMException('Stopped', 'AbortError');

/** Runs `task` after every task already queued for `chat`; a task that throws does not stop the ones behind it. */
export function runExclusive<T>(
	chat: string,
	task: () => Promise<T>,
	signal?: AbortSignal
): Promise<T> {
	const before = tails.get(chat) ?? Promise.resolve();

	let release: () => void = () => undefined;

	const tail = new Promise<void>((resolve) => {
		release = resolve;
	});

	tails.set(chat, tail);
	void tail.then(() => {
		if (tails.get(chat) === tail) tails.delete(chat);
	});

	return new Promise<T>((resolve, reject) => {
		let started = false;
		let gaveUp = false;

		const giveUp = () => {
			if (started) return;

			gaveUp = true;
			reject(stopped());
		};

		if (signal?.aborted) giveUp();
		else signal?.addEventListener('abort', giveUp, { once: true });

		void before.then(async () => {
			signal?.removeEventListener('abort', giveUp);

			if (gaveUp) {
				release();

				return;
			}

			started = true;

			try {
				resolve(await task());
			} catch (error) {
				reject(error);
			} finally {
				release();
			}
		});
	});
}

export const isStopped = (error: Error | DOMException): boolean => error.name === 'AbortError';
