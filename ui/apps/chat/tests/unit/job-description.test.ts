import { describe, expect, it } from 'vitest';
import { jobDescription } from '#lib/utils/schedule-label.ts';

describe('the one-line description of a job', () => {
	it('keeps the first sentence only', () => {
		expect(jobDescription('Read my unread mail. Then tell me what needs a reply. Be brief.')).toBe('Read my unread mail.');
	});

	it('strips markdown and list markers', () => {
		expect(jobDescription('## Plan\n- **Check** the [site](http://x.test) for `price` changes\n- tell me')).toBe('Plan Check the site for price changes tell me');
		expect(jobDescription('1. Look at the news\n2. Summarise')).toBe('Look at the news Summarise');
	});

	it('drops code blocks', () => {
		expect(jobDescription('```\nrm -rf /\n```\nCheck the weather.')).toBe('Check the weather.');
	});

	it('caps a long sentence at about 140 characters on a word boundary', () => {
		const text = jobDescription('word '.repeat(100));

		expect(text.length).toBeLessThanOrEqual(141);
		expect(text.endsWith('…')).toBe(true);
		expect(text).not.toMatch(/\s…$/);
	});

	it('handles empty text and a text without a full stop', () => {
		expect(jobDescription('')).toBe('');
		expect(jobDescription('Check the weather every morning')).toBe('Check the weather every morning');
	});
});
