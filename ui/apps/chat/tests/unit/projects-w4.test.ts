import { describe, expect, it } from 'vitest';
import { findShortcut } from '#lib/constants/shortcut-registry.ts';
import { ROUTES } from '#lib/constants/routes.constants.ts';
import { SIDEBAR_ACTIONS_ITEMS } from '#lib/constants/ui.constants.ts';
import { SidebarAction } from '#lib/enums/ui.enums.ts';
import { accessWords, agoText, attachWords, deleteWords, folderLabelOf, isMovableChat, movedWords, projectInitial, projectLine, removeWords } from '#lib/utils/project-label.ts';

/** Workspaces W4: the Projects pages' words and entry points (docs/plans/workspaces.md section 7). */
describe('the words of a project', () => {
	it('says chats and folders as a person counts them, and leaves a zero out', () => {
		expect(projectLine(4, 2)).toBe('4 chats · 2 folders');
		expect(projectLine(1, 1)).toBe('1 chat · 1 folder');
		expect(projectLine(0, 3)).toBe('3 folders');
		expect(projectLine(2, 0)).toBe('2 chats');
		expect(projectLine(0, 0)).toBe('No chats yet');
	});

	it('shows the first letter or digit as the tile, upper case', () => {
		expect(projectInitial('cs329z')).toBe('C');
		expect(projectInitial('  Spanish class')).toBe('S');
		expect(projectInitial('«ñandú»')).toBe('Ñ');
		expect(projectInitial('7 steps')).toBe('7');
		expect(projectInitial('???')).toBe('·');
	});

	it('says when something last changed', () => {
		const now = 1_700_000_000_000;

		expect(agoText(0, now)).toBe('no activity yet');
		expect(agoText(now - 30_000, now)).toBe('just now');
		expect(agoText(now - 10 * 60_000, now)).toBe('10 min ago');
		expect(agoText(now - 5 * 3_600_000, now)).toBe('5 h ago');
		expect(agoText(now - 3 * 86_400_000, now)).toBe('3 days ago');
	});
});

describe('what deleting a project says it does', () => {
	it('keeps the chats, trashes the project, and never touches the folders', () => {
		const words = deleteWords(3, 2);

		expect(words).toContain('Its 3 chats stay as separate chats');
		expect(words).toContain('trash folder');
		expect(words).toContain('Your 2 folders on this Mac are not touched');
		expect(deleteWords(1, 1)).toContain('Its chat stays as a separate chat');
		expect(deleteWords(1, 1)).toContain('Your folder on this Mac is not touched');
		expect(deleteWords(0, 0)).toContain('It has no chats');
		expect(deleteWords(0, 0)).not.toContain('Your');
		expect(deleteWords(2, 0)).toContain('scheduled tasks it holds keep running and move to your own tasks');
	});

	it('promises nothing the store does not do (no automatic 30 day clean-up exists)', () => {
		expect(deleteWords(2, 1)).not.toMatch(/30 days|automatically|permanently/i);
	});
});

describe('the way in', () => {
	it('has a go-projects shortcut that opens the Projects row, on a key nothing else uses', () => {
		const entry = findShortcut('go-projects');

		expect(entry.destination).toBe(SidebarAction.PROJECTS);
		expect(entry.keys).toEqual(['cmd', '8']);
		expect(SIDEBAR_ACTIONS_ITEMS.some((item) => item.action === SidebarAction.PROJECTS && item.tooltip === 'Projects')).toBe(true);
	});

	it('has the two routes', () => {
		expect(ROUTES.PROJECTS).toBe('/projects');
		expect(ROUTES.PROJECT).toBe('/projects/[id]');
	});
});

describe('the words of a project folder (Q5: attaching is not allowing)', () => {
	it('names the two levels a folder can be at', () => {
		expect(accessWords('ask')).toBe('Asks each time');
		expect(accessWords('always')).toBe('Always allowed');
	});

	it('says attaching gives no access by itself, and names the other projects that have the folder', () => {
		expect(attachWords([])).toContain('Margin asks before it reads or changes anything');
		expect(attachWords([])).not.toContain('also attached');
		expect(attachWords(['Spanish', 'Taxes'])).toContain('It is also attached to Spanish, Taxes.');
	});

	it('says removing takes the permission away and leaves the folder alone', () => {
		expect(removeWords()).toContain('permission you gave for it is removed');
		expect(removeWords()).toContain('stay on your Mac');
	});

	it('names a folder by its last part', () => {
		expect(folderLabelOf('/Users/kofi/CS329Z')).toBe('CS329Z');
		expect(folderLabelOf('/Users/kofi/CS329Z/')).toBe('CS329Z');
		expect(folderLabelOf('/')).toBe('/');
	});
});

describe('what a person is told after a chat moved', () => {
	it('names the project, and says the working folder was reset only when it was', () => {
		expect(movedWords('Spanish class', false)).toBe('Moved to Spanish class.');
		expect(movedWords('Spanish class', true)).toBe('Moved to Spanish class. The folder it was working in is not attached there, so it now works in its own folder.');
		expect(movedWords(null, false)).toBe('Taken out of its project.');
	});
});

describe('which chats can be moved between projects', () => {
	it('moves a chat the person made and no task chat or scheduled run, by one rule', () => {
		expect(isMovableChat({ id: 'abc', workspaceId: 'w' })).toBe(true);
		expect(isMovableChat({ id: 'abc' })).toBe(false); // not placed in a workspace yet
		expect(isMovableChat({ id: 'task-1', workspaceId: 'w' })).toBe(false);
		expect(isMovableChat({ id: 'abc', taskId: 't', workspaceId: 'w' })).toBe(false);
		expect(isMovableChat({ id: 'abc', scheduledRun: { jobId: 'j' }, workspaceId: 'w' })).toBe(false);
		expect(isMovableChat({ id: 'sched-j-1-x', workspaceId: 'w' })).toBe(false);
	});
});
