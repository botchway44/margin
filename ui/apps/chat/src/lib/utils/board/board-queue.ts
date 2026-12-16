/**
 * One line per chat for everything that reads and then writes the chat's board: the model's tool calls on the saved file, the opening of the board (it reads the file),
 * and the closing of it (it saves). Two of them never overlap, so none writes over what another just did (a call arriving while the board is closing waits for the
 * last save and then reads it; a call arriving while the board opens waits until the board is the one that is open).
 */
const tails = new Map<string, Promise<void>>();

/** Runs `task` after every task already queued for `chat`; a task that throws does not stop the ones behind it. */
export function runExclusive<T>(chat: string, task: () => Promise<T>): Promise<T> {
	const before = tails.get(chat) ?? Promise.resolve();
	const run = before.then(task);
	const tail = run.then(
		() => undefined,
		() => undefined
	);

	tails.set(chat, tail);
	void tail.then(() => {
		if (tails.get(chat) === tail) tails.delete(chat);
	});

	return run;
}
