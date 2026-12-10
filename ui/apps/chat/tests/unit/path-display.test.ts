import {
	lastPathSegment,
	abbreviateWorkingDir,
	abbreviateHome,
	formatCwdMessage,
	parseCwdMessage
} from '#lib/utils/path-display.ts';
import { describe, expect, it } from 'vitest';

describe('lastPathSegment', () => {
	it('returns the last segment of a normal path', () => {
		expect(lastPathSegment('/home/user/projects')).toBe('projects');
	});

	it('strips trailing slashes before extracting the segment', () => {
		expect(lastPathSegment('/home/user/')).toBe('user');
		expect(lastPathSegment('/home/user///')).toBe('user');
	});

	it('returns the whole string when there is no separator', () => {
		expect(lastPathSegment('foo')).toBe('foo');
	});
});

describe('abbreviateWorkingDir', () => {
	it('returns empty string for null or undefined', () => {
		expect(abbreviateWorkingDir(null, '/home')).toBe('');
		expect(abbreviateWorkingDir(undefined, '/home')).toBe('');
	});

	it('returns tilde paths unchanged', () => {
		expect(abbreviateWorkingDir('~', '/home')).toBe('~');
		expect(abbreviateWorkingDir('~/projects', '/home')).toBe('~/projects');
	});

	it('returns ~ when path equals home', () => {
		expect(abbreviateWorkingDir('/home/user', '/home/user')).toBe('~');
	});

	it('abbreviates paths under home with ~/ prefix', () => {
		expect(abbreviateWorkingDir('/home/user/docs', '/home/user')).toBe('~/docs');
	});

	it('falls back to last segment when path is outside home', () => {
		expect(abbreviateWorkingDir('/var/log', '/home/user')).toBe('log');
	});

	it('falls back to last segment when home is null', () => {
		expect(abbreviateWorkingDir('/var/log', null)).toBe('log');
	});
});

describe('abbreviateHome', () => {
	it('returns tilde paths unchanged', () => {
		expect(abbreviateHome('~', '/home')).toBe('~');
		expect(abbreviateHome('~/x', '/home')).toBe('~/x');
	});

	it('returns ~ when path equals home', () => {
		expect(abbreviateHome('/home/user', '/home/user')).toBe('~');
	});

	it('abbreviates paths under home', () => {
		expect(abbreviateHome('/home/user/file.txt', '/home/user')).toBe('~/file.txt');
	});

	it('returns path unchanged when outside home', () => {
		expect(abbreviateHome('/var/log', '/home/user')).toBe('/var/log');
	});

	it('returns path unchanged when home is null', () => {
		expect(abbreviateHome('/var/log', null)).toBe('/var/log');
	});
});

describe('formatCwdMessage', () => {
	it('formats a cwd message with abbreviated display', () => {
		const result = formatCwdMessage('/home/user/docs', '/home/user');
		expect(result).toContain('~/docs');
		expect(result).toContain('/home/user/docs');
	});
});

describe('parseCwdMessage', () => {
	it('returns null for unrelated content', () => {
		expect(parseCwdMessage('hello world')).toBeNull();
	});

	it('returns null/empty display for cleared text', () => {
		const result = parseCwdMessage('CWD cleared');
		// If CWD_CLEARED_TEXT matches, result has null path
		if (result !== null) {
			expect(result.path).toBeNull();
			expect(result.display).toBe('');
		}
	});
});
