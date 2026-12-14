/**
 * Opening a Word file (.docx) as safely as a stranger's zip allows (docs/plans/select-and-ask.md 3.7). A .docx is a zip; the viewer needs TWO of its parts and
 * nothing else: `word/document.xml` (the words) and `word/_rels/document.xml.rels` (where links point, read as text and never followed). Pictures, fonts,
 * embedded objects, macros and everything else in the zip are never inflated, so they cannot cost anything.
 *
 * - The sizes the zip DECLARES are read from its central directory first, and a file that declares too much is refused before anything is inflated.
 * - A zip can lie about its sizes, so the declared CRC-32 of each part is checked against what came out: a part cut short by a small declared size does not match.
 * - The work is bounded either way: the inflater is given the declared size as its buffer and writes no further.
 */
import { ASK_DOCX } from '#lib/constants/ask-docx.constants.ts';
import { strFromU8, unzipSync } from 'fflate';

export type DocxParts =
	| { ok: true; document: string; rels: string }
	| { ok: false; reason: 'not-docx' | 'too-big' | 'bad' };

const DOCUMENT = 'word/document.xml';
const RELS = 'word/_rels/document.xml.rels';
const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const ZIP64 = 0xffffffff;

interface Entry {
	name: string;
	crc: number;
	size: number;
}

/** The parts the zip lists (name, declared size, declared CRC), or null when its central directory cannot be read. Bounded: at most `MAX_ENTRIES + 1` are read. */
function listParts(bytes: Uint8Array): { entries: Entry[]; many: boolean } | null {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

	let eocd = -1;

	// the end-of-directory record is in the last 22 + 65,535 bytes
	for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
		if (view.getUint32(i, true) === EOCD) {
			eocd = i;

			break;
		}
	}

	if (eocd < 0) return null;

	const count = view.getUint16(eocd + 10, true);

	let at = view.getUint32(eocd + 16, true);

	const entries: Entry[] = [];
	const decoder = new TextDecoder();

	if (count === 0xffff || at === ZIP64) return { entries, many: true };

	for (let i = 0; i < count && i <= ASK_DOCX.MAX_ENTRIES; i++) {
		if (at + 46 > bytes.length || view.getUint32(at, true) !== CENTRAL) return null;

		const nameLength = view.getUint16(at + 28, true);
		const next =
			at + 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);

		if (next > bytes.length) return null;

		entries.push({
			crc: view.getUint32(at + 16, true),
			name: decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength)),
			size: view.getUint32(at + 24, true)
		});
		at = next;
	}

	return { entries, many: count > ASK_DOCX.MAX_ENTRIES };
}

let table: Uint32Array | null = null;

function crc32(data: Uint8Array): number {
	if (!table) {
		table = new Uint32Array(256);

		for (let n = 0; n < 256; n++) {
			let c = n;

			for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;

			table[n] = c >>> 0;
		}
	}

	let c = 0xffffffff;

	for (let i = 0; i < data.length; i++) c = table[(c ^ data[i]) & 0xff] ^ (c >>> 8);

	return (c ^ 0xffffffff) >>> 0;
}

/** The words part and the relationships part of a .docx, as text; or why not. Never throws. */
export function readDocxParts(bytes: Uint8Array): DocxParts {
	if (bytes.length > ASK_DOCX.MAX_FILE_BYTES) return { ok: false, reason: 'too-big' };

	const listed = listParts(bytes);

	if (!listed) return { ok: false, reason: 'not-docx' };

	if (listed.many) return { ok: false, reason: 'too-big' };

	const document = listed.entries.find((e) => e.name === DOCUMENT);
	const rels = listed.entries.find((e) => e.name === RELS);

	if (!document) return { ok: false, reason: 'not-docx' };

	if (
		document.size === ZIP64 ||
		document.size > ASK_DOCX.MAX_XML_BYTES ||
		(rels && (rels.size === ZIP64 || rels.size > ASK_DOCX.MAX_RELS_BYTES))
	)
		return { ok: false, reason: 'too-big' };

	let files: Record<string, Uint8Array>;

	try {
		files = unzipSync(bytes, {
			filter: (f) => f.name === DOCUMENT || (rels !== undefined && f.name === RELS)
		});
	} catch {
		return { ok: false, reason: 'bad' };
	}

	const words = files[DOCUMENT];
	const links = rels ? files[RELS] : new Uint8Array(0);

	// a zip that declared a smaller size than the part really has is cut short: its CRC is not the declared one
	if (!words || words.length !== document.size || crc32(words) !== document.crc)
		return { ok: false, reason: 'bad' };

	if (rels && (!links || links.length !== rels.size || crc32(links) !== rels.crc))
		return { ok: false, reason: 'bad' };

	return { document: strFromU8(words), ok: true, rels: strFromU8(links ?? new Uint8Array(0)) };
}
