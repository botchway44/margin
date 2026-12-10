import {
	isTextFile,
	isImageFile,
	isPdfFile,
	isAudioFile,
	isVideoFile,
	imageExtras,
	isMediaExtra,
} from '#lib/utils/attachment-type.ts';
import { AttachmentType } from '#lib/enums/index.ts';
import { describe, expect, it } from 'vitest';

describe('isTextFile', () => {
	it('returns false when neither attachment nor uploadedFile is provided', () => {
		expect(isTextFile()).toBe(false);
	});

	it('returns true for attachment with TEXT type', () => {
		const attachment = { type: AttachmentType.TEXT } as Parameters<typeof isTextFile>[0];

		expect(isTextFile(attachment)).toBe(true);
	});

	it('returns true for attachment with LEGACY_CONTEXT type', () => {
		const attachment = { type: AttachmentType.LEGACY_CONTEXT } as Parameters<typeof isTextFile>[0];

		expect(isTextFile(attachment)).toBe(true);
	});

	it('returns false for attachment with IMAGE type', () => {
		const attachment = { type: AttachmentType.IMAGE } as Parameters<typeof isTextFile>[0];

		expect(isTextFile(attachment)).toBe(false);
	});
});

describe('isImageFile', () => {
	it('returns false when neither attachment nor uploadedFile is provided', () => {
		expect(isImageFile()).toBe(false);
	});

	it('returns true for attachment with IMAGE type', () => {
		const attachment = { type: AttachmentType.IMAGE } as Parameters<typeof isImageFile>[0];

		expect(isImageFile(attachment)).toBe(true);
	});

	it('returns false for attachment with PDF type', () => {
		const attachment = { type: AttachmentType.PDF } as Parameters<typeof isImageFile>[0];

		expect(isImageFile(attachment)).toBe(false);
	});
});

describe('isPdfFile', () => {
	it('returns false when neither attachment nor uploadedFile is provided', () => {
		expect(isPdfFile()).toBe(false);
	});

	it('returns true for attachment with PDF type', () => {
		const attachment = { type: AttachmentType.PDF } as Parameters<typeof isPdfFile>[0];

		expect(isPdfFile(attachment)).toBe(true);
	});
});

describe('isAudioFile', () => {
	it('returns false when neither attachment nor uploadedFile is provided', () => {
		expect(isAudioFile()).toBe(false);
	});

	it('returns true for attachment with AUDIO type', () => {
		const attachment = { type: AttachmentType.AUDIO } as Parameters<typeof isAudioFile>[0];

		expect(isAudioFile(attachment)).toBe(true);
	});
});

describe('isVideoFile', () => {
	it('returns false when neither attachment nor uploadedFile is provided', () => {
		expect(isVideoFile()).toBe(false);
	});

	it('returns true for attachment with VIDEO type', () => {
		const attachment = { type: AttachmentType.VIDEO } as Parameters<typeof isVideoFile>[0];

		expect(isVideoFile(attachment)).toBe(true);
	});
});

describe('imageExtras', () => {
	it('returns empty array when extras is undefined', () => {
		expect(imageExtras(undefined)).toEqual([]);
	});

	it('returns only image extras from a mixed list', () => {
		const extras = [
			{ type: AttachmentType.IMAGE, url: 'a.png' },
			{ type: AttachmentType.PDF, url: 'b.pdf' },
			{ type: AttachmentType.IMAGE, url: 'c.png' },
		] as unknown as Parameters<typeof imageExtras>[0];

		const result = imageExtras(extras);

		expect(result).toHaveLength(2);
		expect(result.every((e) => e.type === AttachmentType.IMAGE)).toBe(true);
	});

	it('returns empty array when no extras are images', () => {
		const extras = [
			{ type: AttachmentType.PDF, url: 'b.pdf' },
			{ type: AttachmentType.AUDIO, url: 'c.mp3' },
		] as unknown as Parameters<typeof imageExtras>[0];

		expect(imageExtras(extras)).toEqual([]);
	});
});

describe('isMediaExtra', () => {
	it('returns true for IMAGE type', () => {
		const extra = { type: AttachmentType.IMAGE } as Parameters<typeof isMediaExtra>[0];

		expect(isMediaExtra(extra)).toBe(true);
	});

	it('returns true for AUDIO type', () => {
		const extra = { type: AttachmentType.AUDIO } as Parameters<typeof isMediaExtra>[0];

		expect(isMediaExtra(extra)).toBe(true);
	});

	it('returns true for VIDEO type', () => {
		const extra = { type: AttachmentType.VIDEO } as Parameters<typeof isMediaExtra>[0];

		expect(isMediaExtra(extra)).toBe(true);
	});

	it('returns false for TEXT type', () => {
		const extra = { type: AttachmentType.TEXT } as Parameters<typeof isMediaExtra>[0];

		expect(isMediaExtra(extra)).toBe(false);
	});

	it('returns false for PDF type', () => {
		const extra = { type: AttachmentType.PDF } as Parameters<typeof isMediaExtra>[0];

		expect(isMediaExtra(extra)).toBe(false);
	});
});
