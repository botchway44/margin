/**
 * A fence token that is the same every time a message is built (C-448).
 *
 * The attachment fences of a message (files, MCP resources, selected things) used to take a fresh random token on every build, so the request text of a chat
 * with an attachment changed on every send, and the model server's prompt cache missed from that message on. Here the token comes from the message's id
 * and the block's name instead, so the same message gives the same bytes on every build.
 *
 * Why this is safe: the token's job is that no line of the attached text contains it (`freshToken` in services/ask-parts.ts checks that against the real
 * lines and moves on to the next token when one clashes, and in the end to a random one). Content that is already in the message cannot be made to forge
 * the closer by predicting the token, because a clash is refused whatever the token's value. So the token needs to be unique to the block, not secret,
 * and a hash of the message id keeps it that. The tries after the first only run on a clash, and then the cache loses nothing it had not already lost.
 */
const TRIES_SEPARATOR = '\u0000';

/** A string hashed to 32 bits, mixed with a seed (the cyrb53 family: fast, well spread, no secret needed). */
function mix(text: string, seed: number): number {
	let a = 0xdeadbeef ^ seed;
	let b = 0x41c6ce57 ^ seed;

	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);

		a = Math.imul(a ^ code, 2654435761);
		b = Math.imul(b ^ code, 1597334677);
	}

	a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
	b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);

	return (a ^ b) >>> 0;
}

/** 24 hex characters from `text`. */
export function hashToken(text: string): string {
	return [0, 1, 2].map((seed) => mix(text, seed).toString(16).padStart(8, '0')).join('');
}

/**
 * A `next` function for `freshToken`: its first call gives the token of `seed`, each later call (after a clash) the one of `seed` and the try number.
 * Give it the message id and the block's name, for example `${message.id}:files`.
 */
export function stableTokens(seed: string): () => string {
	let tries = 0;

	return () => hashToken(`${seed}${TRIES_SEPARATOR}${tries++}`);
}
