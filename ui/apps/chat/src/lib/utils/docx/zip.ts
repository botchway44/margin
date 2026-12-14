/**
 * Opening a Word file (.docx) as safely as a stranger's zip allows (docs/plans/select-and-ask.md 3.7). A .docx is a zip; the viewer needs TWO of its parts and
 * nothing else: `word/document.xml` (the words) and `word/_rels/document.xml.rels` (where links point, read as text and never followed). Pictures, fonts,
 * embedded objects, macros and everything else in the zip are never inflated, so they cannot cost anything.
 *
 * - The zip's own central directory is read here (one directory, the one that is used): the sizes it DECLARES are judged before anything is inflated, a part
 *   that appears twice, a zip64 locator (which makes other readers use a different directory) and any compression but stored or deflate are refused.
 * - A part is inflated in small pieces (fflate's streaming `Inflate`) and given up on the moment its output passes the size the zip declared. A zip that lies
 *   small therefore costs at most one piece, never the whole stream (a 10 MB file of zeros inflates to gigabytes). The declared CRC-32 is then checked too.
 */
import { ASK_DOCX } from '#lib/constants/ask-docx.constants.ts';
import { Inflate, strFromU8 } from 'fflate';

export type DocxParts =
	| { ok: true; document: string; rels: string }
	| { ok: false; reason: 'not-docx' | 'too-big' | 'bad' };

const DOCUMENT = 'word/document.xml';
const RELS = 'word/_rels/document.xml.rels';
const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const ZIP64 = 0xffffffff;
const ZIP64_LOCATOR = 0x07064b50;
const LOCAL = 0x04034b50;
/** compressed bytes given to the inflater at a time: deflate cannot expand more than about 1,032 to 1, so a piece makes at most about 1 MB */
const PIECE = 1024;

interface Entry {
	name: string;
	crc: number;
	/** the size the zip declares for the inflated part */
	size: number;
	/** the size it declares for the stored bytes */
	packed: number;
	method: number;
	/** where the part's local header starts */
	local: number;
}

interface Listing {
	entries: Entry[];
	many: boolean;
	/** a zip64 locator or a zip64 marker: other readers would use a different directory than this one */
	zip64: boolean;
}

/** The parts the zip lists, or null when its central directory cannot be read. Bounded: at most `MAX_ENTRIES + 1` are read. */
function listParts(bytes: Uint8Array): Listing | null {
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
	const zip64 =
		(eocd >= 20 && view.getUint32(eocd - 20, true) === ZIP64_LOCATOR) ||
		count === 0xffff ||
		at === ZIP64;

	if (zip64) return { entries, many: false, zip64 };

	for (let i = 0; i < count && i <= ASK_DOCX.MAX_ENTRIES; i++) {
		if (at + 46 > bytes.length || view.getUint32(at, true) !== CENTRAL) return null;

		const nameLength = view.getUint16(at + 28, true);
		const next =
			at + 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);

		if (next > bytes.length) return null;

		entries.push({
			crc: view.getUint32(at + 16, true),
			local: view.getUint32(at + 42, true),
			method: view.getUint16(at + 10, true),
			name: decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength)),
			packed: view.getUint32(at + 20, true),
			size: view.getUint32(at + 24, true)
		});
		at = next;
	}

	return { entries, many: count > ASK_DOCX.MAX_ENTRIES, zip64: false };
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

/**
 * The part's bytes, exactly `entry.size` of them, or null. Stored bytes are copied; deflated bytes are inflated in pieces and given up on the moment the
 * output would pass the declared size, so a zip that lies small never makes the page inflate its whole (possibly gigabyte-long) stream.
 */
function extract(bytes: Uint8Array, entry: Entry): Uint8Array | null {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

	if (entry.local + 30 > bytes.length || view.getUint32(entry.local, true) !== LOCAL) return null;

	const start =
		entry.local +
		30 +
		view.getUint16(entry.local + 26, true) +
		view.getUint16(entry.local + 28, true);
	const data = bytes.subarray(start, start + entry.packed);

	if (start + entry.packed > bytes.length) return null;

	if (entry.method === 0) return data.length === entry.size ? data : null;

	const out = new Uint8Array(entry.size);

	let at = 0;
	let over = false;

	const inflate = new Inflate((chunk) => {
		if (over || at + chunk.length > entry.size) over = true;
		else {
			out.set(chunk, at);
			at += chunk.length;
		}
	});

	try {
		for (let i = 0; i < data.length && !over; i += PIECE)
			inflate.push(data.subarray(i, i + PIECE), i + PIECE >= data.length);
	} catch {
		return null;
	}

	return !over && at === entry.size ? out : null;
}

/** The words part and the relationships part of a .docx, as text; or why not. Never throws. */
export function readDocxParts(bytes: Uint8Array): DocxParts {
	if (bytes.length > ASK_DOCX.MAX_FILE_BYTES) return { ok: false, reason: 'too-big' };

	const listed = listParts(bytes);

	if (!listed) return { ok: false, reason: 'not-docx' };

	if (listed.many) return { ok: false, reason: 'too-big' };

	if (listed.zip64) return { ok: false, reason: 'bad' };

	const named = (name: string) => listed.entries.filter((e) => e.name === name);
	const [document, ...moreDocuments] = named(DOCUMENT);
	const [rels, ...moreRels] = named(RELS);

	if (!document) return { ok: false, reason: 'not-docx' };

	// a part that appears twice is read twice by some readers and once by others: refused
	if (moreDocuments.length > 0 || moreRels.length > 0) return { ok: false, reason: 'bad' };

	if (document.size > ASK_DOCX.MAX_XML_BYTES || (rels && rels.size > ASK_DOCX.MAX_RELS_BYTES))
		return { ok: false, reason: 'too-big' };

	for (const entry of rels ? [document, rels] : [document])
		if (entry.method !== 0 && entry.method !== 8) return { ok: false, reason: 'bad' };

	const words = extract(bytes, document);
	const links = rels ? extract(bytes, rels) : new Uint8Array(0);

	// a part cut short, longer than it said or with another CRC than the one declared is not the file that was judged
	if (!words || !links || crc32(words) !== document.crc || (rels && crc32(links) !== rels.crc))
		return { ok: false, reason: 'bad' };

	return { document: strFromU8(words), ok: true, rels: strFromU8(links) };
}
