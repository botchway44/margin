import { AttachmentType } from '#lib/enums/attachment.enums.ts';
import { askStore } from '#lib/stores/ask.svelte.ts';
import type { AskItem } from '#lib/types/index.ts';
import { beforeEach, describe, expect, it } from 'vitest';

const item = (id: string, quote = `words ${id}`): AskItem => ({
	at: { lines: [1, 2] },
	comment: '',
	id,
	kind: 'words',
	quote,
	source: { from: 'file', label: 'a file in Margin', title: 'plan.md', where: 'plan.md', version: '100:20' }
});

beforeEach(() => askStore.reset());

describe('the ask store keeps selected things per chat for the session', () => {
	it('keeps each chat\'s things apart, and the new-chat composer apart from both', () => {
		askStore.add('chat-a', item('a1'));
		askStore.add('chat-b', item('b1'));
		askStore.add('__new_chat__', item('n1'));

		expect(askStore.items('chat-a').map((i) => i.id)).toEqual(['a1']);
		expect(askStore.items('chat-b').map((i) => i.id)).toEqual(['b1']);
		expect(askStore.items('__new_chat__').map((i) => i.id)).toEqual(['n1']);
		expect(askStore.count('chat-a')).toBe(1);
		expect(askStore.count('nobody')).toBe(0);
	});

	it('adds, comments, moves and removes in place', () => {
		askStore.add('c', item('1'));
		askStore.add('c', item('2'));
		askStore.setComment('c', '2', 'why is this here');
		askStore.move('c', '2', 0);

		expect(askStore.items('c').map((i) => [i.id, i.comment])).toEqual([['2', 'why is this here'], ['1', '']]);

		askStore.remove('c', '2');

		expect(askStore.items('c').map((i) => i.id)).toEqual(['1']);
	});

	it('says which cap refused an add and keeps the list as it was', () => {
		for (let i = 0; i < 20; i++) askStore.add('c', item(`i${i}`, 'a'));

		expect(askStore.add('c', item('late'))).toMatchObject({ ok: false, reason: 'items' });
		expect(askStore.count('c')).toBe(20);
	});

	it('Remove all keeps what it removed so Undo can bring it back in the same order', () => {
		askStore.add('c', item('1'));
		askStore.add('c', item('2'));

		const gone = askStore.clear('c');

		expect(askStore.count('c')).toBe(0);

		askStore.restore('c', gone);

		expect(askStore.items('c').map((i) => i.id)).toEqual(['1', '2']);
	});

	it('Send takes the things as extras, in order, and leaves the list empty; a file that changed is marked', () => {
		askStore.add('c', item('1'));
		askStore.add('c', item('2'));

		const extras = askStore.consumeAsExtras('c', (source) => (source.where === 'plan.md' ? '999:21' : undefined));

		expect(extras.map((e) => e.type)).toEqual([AttachmentType.SELECTION, AttachmentType.SELECTION]);
		expect(extras.map((e) => e.quote)).toEqual(['words 1', 'words 2']);
		expect(extras.every((e) => e.changed === true)).toBe(true);
		expect(askStore.count('c')).toBe(0);
		expect(askStore.consumeAsExtras('c', () => undefined)).toEqual([]);
	});

	it('a file that is as it was selected is not marked changed', () => {
		askStore.add('c', item('1'));

		const [extra] = askStore.consumeAsExtras('c', () => '100:20');

		expect(extra.changed).toBeUndefined();
	});

	it('remembers the card that was just added, so its comment can open', () => {
		askStore.add('c', item('1'));

		expect(askStore.justAdded).toEqual({ id: '1', key: 'c' });

		askStore.settle();

		expect(askStore.justAdded).toBeNull();
	});
});

describe('Undo puts things back without losing newer ones (review of #662)', () => {
	it('Undo after Remove all keeps what was added since', () => {
		askStore.add('c', item('1'));
		askStore.add('c', item('2'));

		const gone = askStore.clear('c');

		askStore.add('c', item('3'));
		askStore.restore('c', gone);

		expect(askStore.items('c').map((i) => i.id)).toEqual(['1', '2', '3']);
	});

	it('Undo of one removal puts it back where it was', () => {
		askStore.add('c', item('1'));
		askStore.add('c', item('2'));
		askStore.add('c', item('3'));

		const at = askStore.items('c').findIndex((i) => i.id === '2');
		const gone = askStore.items('c')[at];

		askStore.remove('c', '2');
		askStore.restoreOne('c', gone, at);

		expect(askStore.items('c').map((i) => i.id)).toEqual(['1', '2', '3']);
	});
});
