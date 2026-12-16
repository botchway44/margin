/** Reads one field of an answer from the store without trusting it and without casts: a string, a number, a flag or an object, else the fallback. */

export function text(item: object, key: string): string | undefined {
	const value = Object.entries(item).find(([name]) => name === key)?.[1];

	return typeof value === 'string' ? value : undefined;
}

export function num(item: object, key: string): number {
	const value = Object.entries(item).find(([name]) => name === key)?.[1];

	return typeof value === 'number' ? value : 0;
}

export function flag(item: object, key: string): boolean {
	return Object.entries(item).find(([name]) => name === key)?.[1] === true;
}

export function field(body: object, key: string): object | null {
	const value = Object.entries(body).find(([name]) => name === key)?.[1];

	return typeof value === 'object' ? value : null;
}
