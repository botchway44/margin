// Review of #663: how a PDF is opened. (1) the options pdf.js gets are exactly the hardened ones, for EVERY place that opens a PDF; (2) a PDF that is still
// loading is closed when the viewer goes (its worker would leak for ever), a document that finishes loading after that is destroyed, and a retry closes the
// old one first; (3) a file over the byte cap is refused from its listed size, before anything is downloaded.
import { ASK_PDF } from '#lib/constants/ask-pdf.constants.ts';
import { createPdfSlot, PdfClosed, PdfTooBig, overByteCap, type PdfLoading } from '#lib/utils/ask/pdf-open.ts';
import { hardenedPdfOptions } from '#lib/utils/pdf-options.ts';
import { describe, expect, it } from 'vitest';

interface FakeDoc {
	destroyed: boolean;
	destroy: () => Promise<void>;
}

const fakeDoc = (): FakeDoc => {
	const doc: FakeDoc = { destroy: async () => void (doc.destroyed = true), destroyed: false };

	return doc;
};

/** a loader whose documents finish when the test says so */
function loader() {
	const tasks: { destroyed: boolean; options: ReturnType<typeof hardenedPdfOptions>; finish: (d: FakeDoc) => void; fail: (e: Error) => void }[] = [];
	const load = async (options: ReturnType<typeof hardenedPdfOptions>): Promise<PdfLoading<FakeDoc>> => {
		let finish: (d: FakeDoc) => void = () => undefined;
		let fail: (e: Error) => void = () => undefined;
		const promise = new Promise<FakeDoc>((resolve, reject) => ((finish = resolve), (fail = reject)));
		const task = { destroyed: false, fail: (e: Error) => fail(e), finish: (d: FakeDoc) => finish(d), options };

		tasks.push(task);

		return { destroy: async () => void (task.destroyed = true), promise };
	};

	return { load, tasks };
}

const bytes = new Uint8Array([37, 80, 68, 70]).buffer;

describe('the options pdf.js is given', () => {
	it('are the hardened ones: no eval, no XFA, image and canvas caps, the bytes themselves (never an address), nothing that scripts or fetches', () => {
		const o = hardenedPdfOptions(bytes);

		expect(o.isEvalSupported).toBe(false);
		expect(o.enableXfa).toBe(false);
		expect(o.maxImageSize).toBeGreaterThan(0);
		expect(o.maxImageSize).toBeLessThanOrEqual(16 * 1024 * 1024);
		expect(o.canvasMaxAreaInBytes).toBeGreaterThan(0);
		expect(o.data).toBeInstanceOf(Uint8Array);
		expect('url' in o).toBe(false);
		expect(Object.keys(o).filter((k) => /script|url|range|stream|withCredentials|httpHeaders/i.test(k))).toEqual([]);
	});

	it('are a copy: opening a file leaves the caller\'s bytes alone', () => {
		const o = hardenedPdfOptions(bytes);

		expect(o.data).toBeInstanceOf(Uint8Array);
		expect((o.data as Uint8Array).buffer).not.toBe(bytes);
	});

	it('are what the slot hands the loader', async () => {
		const l = loader();
		const slot = createPdfSlot(l.load);
		const opening = slot.open(bytes);

		await Promise.resolve();
		await Promise.resolve();
		expect(l.tasks[0].options.isEvalSupported).toBe(false);
		expect(l.tasks[0].options.enableXfa).toBe(false);
		l.tasks[0].finish(fakeDoc());
		await opening;
	});
});

describe('a PDF that is still loading when the viewer goes', () => {
	it('is destroyed (its worker is freed), and the open says it was closed', async () => {
		const l = loader();
		const slot = createPdfSlot(l.load);
		const opening = slot.open(bytes);
		const settled = opening.then(() => 'opened', (e: unknown) => (e instanceof PdfClosed ? 'closed' : 'failed'));

		await Promise.resolve();
		await Promise.resolve();
		slot.close();
		expect(l.tasks[0].destroyed).toBe(true);
		l.tasks[0].fail(new Error('destroyed'));
		expect(await settled).toBe('closed');
	});

	it('a document that finishes loading AFTER the viewer went is destroyed at once', async () => {
		const l = loader();
		const slot = createPdfSlot(l.load);
		const opening = slot.open(bytes).catch(() => undefined);
		const late = fakeDoc();

		await Promise.resolve();
		await Promise.resolve();
		slot.close();
		l.tasks[0].finish(late);
		await opening;
		await Promise.resolve();
		expect(late.destroyed).toBe(true);
	});

	it('a Retry (a second open) closes the first one before it starts', async () => {
		const l = loader();
		const slot = createPdfSlot(l.load);
		const first = slot.open(bytes).catch(() => undefined);

		await Promise.resolve();
		await Promise.resolve();

		const second = slot.open(bytes);

		await Promise.resolve();
		await Promise.resolve();
		expect(l.tasks[0].destroyed).toBe(true);
		expect(l.tasks[1].destroyed).toBe(false);

		const doc = fakeDoc();

		l.tasks[1].finish(doc);
		expect(await second).toBe(doc);
		// pdf.js rejects a load that was destroyed
		l.tasks[0].fail(new Error('destroyed'));
		await first;
		expect(doc.destroyed).toBe(false);
	});

	it('an open document is destroyed by close, once', async () => {
		const l = loader();
		const slot = createPdfSlot(l.load);
		const opening = slot.open(bytes);

		await Promise.resolve();
		await Promise.resolve();

		const doc = fakeDoc();

		l.tasks[0].finish(doc);
		await opening;
		slot.close();
		expect(doc.destroyed).toBe(true);
	});
});

describe('the byte cap', () => {
	it('refuses a file over the cap from its listed size, so nothing is downloaded', () => {
		expect(overByteCap(ASK_PDF.MAX_BYTES)).toBe(false);
		expect(overByteCap(ASK_PDF.MAX_BYTES + 1)).toBe(true);
		expect(overByteCap(undefined)).toBe(false);
	});

	it('refuses bytes over the cap even when the listed size was missing', async () => {
		const l = loader();
		const slot = createPdfSlot(l.load, 100);

		await expect(slot.open(new ArrayBuffer(101))).rejects.toBeInstanceOf(PdfTooBig);
		expect(l.tasks).toHaveLength(0);
	});
});
