import { directoriesNamed } from '#lib/utils/working-directory.ts';
import { describe, expect, it } from 'vitest';

const entry = (path: string) => ({ path }) as Parameters<typeof directoriesNamed>[1][number];

describe('directoriesNamed', () => {
	const base = '/Users/me';

	it('returns EVERY folder with that name, not the first: two folders called CS329Z are two answers', () => {
		const found = directoriesNamed(
			base,
			[entry('Documents/School/CS329Z'), entry('Documents/Github/CS329Z')],
			'CS329Z'
		);

		expect(found).toEqual(['/Users/me/Documents/School/CS329Z', '/Users/me/Documents/Github/CS329Z']);
	});

	it('matches the whole last name only, ignoring case, and lists a path once', () => {
		const found = directoriesNamed(
			base,
			[
				entry('Documents/Github/cs329z'),
				entry('Documents/Github/cs329z'),
				entry('Documents/Github/CS329Z-old'),
				entry('Documents/CS329Z/notes')
			],
			'CS329Z'
		);

		expect(found).toEqual(['/Users/me/Documents/Github/cs329z']);
	});

	it('is empty when nothing matches', () => {
		expect(directoriesNamed(base, [entry('Documents/x')], 'CS329Z')).toEqual([]);
	});
});
