/** `promise`, or a rejection with `message` when it has not settled within `ms` (the timer is always cleared). */
export function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error(message)), ms);

		promise.then(
			(value) => {
				clearTimeout(timer);
				resolve(value);
			},
			(error: Error) => {
				clearTimeout(timer);
				reject(error);
			}
		);
	});
}
