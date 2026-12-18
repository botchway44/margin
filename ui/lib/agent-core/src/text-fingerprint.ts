/** A short fixed-size fingerprint of a text (two 32-bit FNV-1a hashes with different seeds, 16 hex characters). Not a security hash: it tells "the same text" from "not the same text". */
export function fingerprint(text: string): string {
	let a = 0x811c9dc5;
	let b = 0x01000193 ^ text.length;

	for (let i = 0; i < text.length; i++) {
		const c = text.charCodeAt(i);

		a = Math.imul(a ^ c, 0x01000193);
		b = Math.imul(b ^ c, 0x85ebca6b) ^ (b >>> 13);
	}

	return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}
