import { getPreviewText, generateConversationTitle } from '#lib/utils/text.ts';
import { describe, expect, it, vi } from 'vitest';

// Mock the constants module to avoid the missing @ggml-org/llama-ui/enums dependency
vi.mock('#lib/constants/index.ts', () => ({
	NEWLINE: '\n'
}));

// Mock the mention-badge module to avoid its dependencies
vi.mock('#lib/utils/mention-badge.ts', () => ({
	stripMentionLinks: (value: string) => value
}));

describe('getPreviewText', () => {
	it('returns the content unchanged when it is shorter than max', () => {
		expect(getPreviewText('hello', 10)).toBe('hello');
		expect(getPreviewText('short', 100)).toBe('short');
	});

	it('truncates and adds ellipsis when content exceeds max', () => {
		expect(getPreviewText('hello world', 5)).toBe('hello...');
		expect(getPreviewText('a'.repeat(200), 150)).toBe('a'.repeat(150) + '...');
	});

	it('uses default max of 150 when not specified', () => {
		const longText = 'x'.repeat(200);
		const result = getPreviewText(longText);
		expect(result).toBe('x'.repeat(150) + '...');
	});

	it('handles empty string', () => {
		expect(getPreviewText('', 10)).toBe('');
		expect(getPreviewText('')).toBe('');
	});
});

describe('generateConversationTitle', () => {
	it('returns trimmed content when useFirstLine is false', () => {
		expect(generateConversationTitle('  hello world  ')).toBe('hello world');
		expect(generateConversationTitle('multi\nline\ntext')).toBe('multi\nline\ntext');
	});

	it('returns first non-empty line when useFirstLine is true', () => {
		expect(generateConversationTitle('  first line  \nsecond line', true)).toBe('first line');
		expect(generateConversationTitle('\n\nfirst non-empty\nsecond', true)).toBe('first non-empty');
	});

	it('returns trimmed content when all lines are empty and useFirstLine is true', () => {
		expect(generateConversationTitle('   \n   \n   ', true)).toBe('');
	});

	it('handles empty string', () => {
		expect(generateConversationTitle('')).toBe('');
		expect(generateConversationTitle('', true)).toBe('');
	});
});