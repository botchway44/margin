import { directoriesNamed } from '#lib/utils/working-directory.ts';
import { describe, expect, it } from 'vitest';

const entry = (path: string) => ({ path }) as Parameters<typeof directoriesNamed>[1][number];

describe('directoriesNamed', () => {
	const base = '/Users/me';

	it('returns EVERY folder with that name, not the first: two folders called my-project are two answers', () => {
		const found = directoriesNamed(
			base,
			[entry('Documents/School/my-project'), entry('Documents/Github/my-project')],
			'my-project'
		);

		expect(found).toEqual(['/Users/me/Documents/School/my-project', '/Users/me/Documents/Github/my-project']);
	});

	it('matches the whole last name only, ignoring case, and lists a path once', () => {
		const found = directoriesNamed(
			base,
			[
				entry('Documents/Github/my-project'),
				entry('Documents/Github/my-project'),
				entry('Documents/Github/my-project-old'),
				entry('Documents/my-project/notes')
			],
			'my-project'
		);

		expect(found).toEqual(['/Users/me/Documents/Github/my-project']);
	});

	it('is empty when nothing matches', () => {
		expect(directoriesNamed(base, [entry('Documents/x')], 'my-project')).toEqual([]);
	});
});
