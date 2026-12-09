import { COMPACTION } from '#lib/constants/index.ts';
import { MessageRole, MessageType } from '#lib/enums/index.ts';
import type { DatabaseMessage } from '#lib/types/index.ts';
import {
	canCompactMessages,
	compactionCut,
	compactionTokensBefore,
	sliceAtLastCompaction
} from '#lib/utils/index.ts';
import { setEpisodesDir } from '#lib/utils/episodes-dir';
import { afterEach, describe, expect, it } from 'vitest';

const CONV_ID = 'conv';

function makeMessage(
	id: string,
	role: MessageRole,
	content: string,
	type: MessageType = MessageType.TEXT
): DatabaseMessage {
	return {
		children: [],
		content,
		convId: CONV_ID,
		id,
		parent: null,
		role,
		timestamp: 0,
		type
	} as DatabaseMessage;
}

function makeCompactionNode(id: string, summary: string, kept?: number): DatabaseMessage {
	return { ...makeMessage(id, MessageRole.USER, summary, MessageType.COMPACTION), kept };
}

describe('sliceAtLastCompaction', () => {
	it('returns the list unchanged when no compaction node is present', () => {
		const messages = [
			makeMessage('u1', MessageRole.USER, 'hi'),
			makeMessage('a1', MessageRole.ASSISTANT, 'hello')
		];

		expect(sliceAtLastCompaction(messages)).toBe(messages);
	});

	it('drops messages before the boundary and keeps the system prefix', () => {
		const system = makeMessage('s1', MessageRole.SYSTEM, 'be brief', MessageType.SYSTEM);
		const messages = [
			system,
			makeMessage('u1', MessageRole.USER, 'old question'),
			makeMessage('a1', MessageRole.ASSISTANT, 'old answer'),
			makeCompactionNode('c1', 'summary'),
			makeMessage('u2', MessageRole.USER, 'new question')
		];
		const sliced = sliceAtLastCompaction(messages);

		expect(sliced.map((m) => m.id)).toEqual(['s1', 'c1', 'u2']);
		expect(sliced[0]).toBe(system);
	});

	it('frames the compaction node content without mutating the original', () => {
		const node = makeCompactionNode('c1', 'summary text');
		const messages = [makeMessage('u1', MessageRole.USER, 'question'), node];
		const sliced = sliceAtLastCompaction(messages);
		const framed = COMPACTION.CONTEXT_TEMPLATE.replace(
			COMPACTION.SUMMARY_PLACEHOLDER,
			() => 'summary text'
		);

		expect(sliced[0].content).toBe(framed);
		expect(sliced[0].role).toBe(MessageRole.USER);
		expect(node.content).toBe('summary text');
	});

	it('frames a summary as written, whatever it holds', () => {
		const summary = "echo $HOME $& $$ $'";
		const sliced = sliceAtLastCompaction([makeCompactionNode('c1', summary)]);
		const [before, after] = COMPACTION.CONTEXT_TEMPLATE.split(COMPACTION.SUMMARY_PLACEHOLDER);

		expect(sliced[0].content).toBe(before + summary + after);
	});

	it('slices at the last boundary when the branch was compacted twice', () => {
		const messages = [
			makeCompactionNode('c1', 'first summary'),
			makeMessage('u1', MessageRole.USER, 'question'),
			makeMessage('a1', MessageRole.ASSISTANT, 'answer'),
			makeCompactionNode('c2', 'second summary'),
			makeMessage('u2', MessageRole.USER, 'follow-up')
		];
		const sliced = sliceAtLastCompaction(messages);

		expect(sliced.map((m) => m.id)).toEqual(['c2', 'u2']);
	});

	it('ignores an empty node left by an interrupted compaction', () => {
		const messages = [
			makeMessage('u1', MessageRole.USER, 'question'),
			makeMessage('a1', MessageRole.ASSISTANT, 'answer'),
			makeCompactionNode('c1', '')
		];

		expect(sliceAtLastCompaction(messages)).toBe(messages);
	});
});

describe('sliceAtLastCompaction with kept steps', () => {
	const ids = (messages: DatabaseMessage[]) => messages.map((m) => m.id);

	it('keeps the last steps before the node, a tool result with its call', () => {
		const messages = [
			makeMessage('s1', MessageRole.SYSTEM, 'be brief', MessageType.SYSTEM),
			makeMessage('u1', MessageRole.USER, 'first'),
			makeMessage('a1', MessageRole.ASSISTANT, 'calling'),
			makeMessage('t1', MessageRole.TOOL, 'result'),
			makeMessage('u2', MessageRole.USER, 'second'),
			makeMessage('a2', MessageRole.ASSISTANT, 'answer'),
			makeCompactionNode('c1', 'summary', 3),
			makeMessage('u3', MessageRole.USER, 'next')
		];

		expect(ids(sliceAtLastCompaction(messages))).toEqual([
			's1',
			'c1',
			'a1',
			't1',
			'u2',
			'a2',
			'u3'
		]);
	});

	it('counts the kept steps across an older node, which it drops', () => {
		const messages = [
			makeMessage('u1', MessageRole.USER, 'first'),
			makeMessage('a1', MessageRole.ASSISTANT, 'one'),
			makeCompactionNode('c1', 'first summary', 1),
			makeMessage('u2', MessageRole.USER, 'second'),
			makeMessage('a2', MessageRole.ASSISTANT, 'two'),
			makeCompactionNode('c2', 'second summary', 3),
			makeMessage('u3', MessageRole.USER, 'next')
		];

		expect(ids(sliceAtLastCompaction(messages))).toEqual(['c2', 'a1', 'u2', 'a2', 'u3']);
	});

	it('keeps every step when it keeps more than there are, and none without kept', () => {
		const messages = [
			makeMessage('u1', MessageRole.USER, 'first'),
			makeMessage('a1', MessageRole.ASSISTANT, 'one'),
			makeCompactionNode('c1', 'summary', 9)
		];

		expect(ids(sliceAtLastCompaction(messages))).toEqual(['c1', 'u1', 'a1']);
		expect(
			ids(sliceAtLastCompaction([...messages.slice(0, 2), makeCompactionNode('c1', 's')]))
		).toEqual(['c1']);
	});
});

describe('compactionCut', () => {
	const view = [
		makeMessage('s1', MessageRole.SYSTEM, 'be brief', MessageType.SYSTEM),
		makeMessage('u1', MessageRole.USER, 'first'),
		makeMessage('a1', MessageRole.ASSISTANT, 'calling'),
		makeMessage('t1', MessageRole.TOOL, 'result'),
		makeMessage('u2', MessageRole.USER, 'second'),
		makeMessage('a2', MessageRole.ASSISTANT, 'answer')
	];

	it('cuts before the preserved steps, never between a call and its result', () => {
		expect(compactionCut(view, 2)).toBe(4);
		expect(compactionCut(view, 3)).toBe(2);
		expect(compactionCut(view, 0)).toBe(view.length);
	});

	it('cuts nowhere when no step lies before the preserved ones', () => {
		expect(compactionCut(view, 4)).toBeNull();
		expect(compactionCut(view, 5)).toBeNull();
	});

	it('leaves the preserved steps as the model reads them once compacted', () => {
		const cut = compactionCut(view, 2)!;
		const compacted = sliceAtLastCompaction([...view, makeCompactionNode('c1', 'summary', 2)]);

		expect(compacted.slice(2)).toEqual(view.slice(cut));
		expect(compacted.slice(0, 2).map((m) => m.id)).toEqual(['s1', 'c1']);
	});
});

describe('canCompactMessages', () => {
	it('rejects a branch with no step before the preserved ones', () => {
		expect(canCompactMessages([makeMessage('u1', MessageRole.USER, 'hi')], 1)).toBe(false);
	});

	it('accepts a branch with a step before the preserved ones', () => {
		const messages = [
			makeMessage('u1', MessageRole.USER, 'hi'),
			makeMessage('a1', MessageRole.ASSISTANT, 'hello')
		];

		expect(canCompactMessages(messages, 1)).toBe(true);
		expect(canCompactMessages(messages, 2)).toBe(false);
	});

	it('rejects a branch with nothing new since the last compaction', () => {
		const messages = [
			makeMessage('u1', MessageRole.USER, 'hi'),
			makeMessage('a1', MessageRole.ASSISTANT, 'hello'),
			makeCompactionNode('c1', 'summary', 1)
		];

		expect(canCompactMessages(messages, 1)).toBe(false);
	});

	it('accepts a compacted branch once a new step exists past the preserved ones', () => {
		const messages = [
			makeCompactionNode('c1', 'summary'),
			makeMessage('u1', MessageRole.USER, 'next'),
			makeMessage('a1', MessageRole.ASSISTANT, 'reply')
		];

		expect(canCompactMessages(messages, 1)).toBe(true);
	});

	it('accepts a branch whose trailing compaction node is empty', () => {
		const messages = [
			makeMessage('u1', MessageRole.USER, 'hi'),
			makeMessage('a1', MessageRole.ASSISTANT, 'hello'),
			makeCompactionNode('c1', '')
		];

		expect(canCompactMessages(messages, 1)).toBe(true);
	});
});

describe('compactionTokensBefore', () => {
	function withTimings(
		message: DatabaseMessage,
		timings: { cache_n?: number; predicted_n?: number; prompt_n?: number }
	): DatabaseMessage {
		return { ...message, timings } as DatabaseMessage;
	}

	it('reports the context the branch carried before the compaction', () => {
		const previous = withTimings(makeMessage('a1', MessageRole.ASSISTANT, 'hello'), {
			cache_n: 200,
			predicted_n: 118,
			prompt_n: 42000
		});
		const node = makeCompactionNode('c1', 'summary');

		expect(compactionTokensBefore([previous, node], node)).toBe(42318);
	});

	it('ignores the node own stamped timings', () => {
		const previous = withTimings(makeMessage('a1', MessageRole.ASSISTANT, 'hello'), {
			prompt_n: 42000
		});
		const node = withTimings(makeCompactionNode('c1', 'summary'), { prompt_n: 3204 });

		expect(compactionTokensBefore([previous, node], node)).toBe(42000);
	});

	it('reports nothing while no message ahead of the node is stamped', () => {
		const previous = makeMessage('a1', MessageRole.ASSISTANT, 'hello');
		const node = withTimings(makeCompactionNode('c1', 'summary'), { prompt_n: 3204 });

		expect(compactionTokensBefore([previous, node], node)).toBeNull();
	});

	it('reports nothing when the node is the first message', () => {
		expect(
			compactionTokensBefore(
				[makeCompactionNode('c1', 'summary')],
				makeCompactionNode('c1', 'summary')
			)
		).toBeNull();
	});

	it('falls back to the previous compaction node when no turn follows it', () => {
		const earlier = withTimings(makeCompactionNode('c0', 'older'), { prompt_n: 2800 });
		const node = makeCompactionNode('c1', 'summary');

		expect(compactionTokensBefore([earlier, node], node)).toBe(2800);
	});
});

describe('the actions ledger in the frame', () => {
	const ledgerLines = (count: number): string =>
		Array.from(
			{ length: count },
			(_, i) =>
				`${i + 1}. exec_shell_command make step${i} -> ok: make step${i}; exit 0 [facts: E-44${i}]`
		).join('\n');
	const framed = (node: DatabaseMessage): string => {
		const sliced = sliceAtLastCompaction([
			makeMessage('u1', MessageRole.USER, 'old question'),
			node,
			makeMessage('u2', MessageRole.USER, 'new question')
		]);

		return sliced.find((m) => m.id === node.id)?.content ?? '';
	};

	it('puts the ledger lines after the summary when the node has them', () => {
		const node = { ...makeCompactionNode('c1', 'The user ran some builds.'), ledger: ledgerLines(3) };
		const content = framed(node);

		expect(content).toContain('The user ran some builds.');
		expect(content).toContain(COMPACTION.LEDGER_INTRO);
		expect(content).toContain('3. exec_shell_command make step2');
		expect(content.indexOf('The user ran')).toBeLessThan(content.indexOf(COMPACTION.LEDGER_INTRO));
	});

	it('keeps a planted tool fact the summary writer dropped, in 10 of 10 runs', () => {
		let found = 0;

		for (let run = 0; run < 10; run++) {
			const ledger = `${ledgerLines(5 + run)}\n99. web_fetch https://example.com/a -> FAILED: E-4471 refund window closed [facts: E-4471]`;
			const node = { ...makeCompactionNode('c1', 'A summary that left it out.'), ledger };

			if (framed(node).includes('E-4471')) found += 1;
		}

		expect(found).toBe(10);
	});

	it('is the old frame, byte for byte, when the node has no ledger', () => {
		const node = makeCompactionNode('c1', 'summary');

		expect(framed(node)).not.toContain(COMPACTION.LEDGER_INTRO);
		expect(framed(node)).toBe(
			COMPACTION.CONTEXT_TEMPLATE.replace(COMPACTION.SUMMARY_PLACEHOLDER, () => 'summary')
		);
	});

	it('adds at most the frame budget for 300 steps, dropping the oldest lines first', () => {
		const node = { ...makeCompactionNode('c1', 's'), ledger: ledgerLines(300) };
		const added = framed(node).length - framed(makeCompactionNode('c1', 's')).length;

		expect(added / COMPACTION.CHARS_PER_TOKEN).toBeLessThanOrEqual(COMPACTION.MEMORY_FRAME_MAX_TOKENS);
		expect(framed(node)).toContain('300. exec_shell_command');
		expect(framed(node)).not.toContain('\n1. exec_shell_command');
	});

	it('is not added twice when the list was already cut and framed', () => {
		const node = { ...makeCompactionNode('c1', 's'), ledger: ledgerLines(2) };
		const once = sliceAtLastCompaction([node, makeMessage('u2', MessageRole.USER, 'q')]);
		const twice = sliceAtLastCompaction(once);

		expect(twice[0].content).toBe(once[0].content);
	});
});

describe('the manifest of the stored notes in the frame', () => {
	const DIR = '/Users/x/.margin/chats/conv/episodes';
	const MANIFEST = [
		'Earlier parts of this chat are stored as notes on this Mac.',
		'  n1   Tue 9 Dec 08:02 to 08:40  Setting up the orders database   [3 decisions, 12 actions]',
		'  1. Open it with read_file: {dir}/node-NN.md'
	].join('\n');
	const framed = (node: DatabaseMessage): string => {
		const sliced = sliceAtLastCompaction([
			makeMessage('u1', MessageRole.USER, 'old question'),
			node,
			makeMessage('u2', MessageRole.USER, 'new question')
		]);

		return sliced.find((m) => m.id === node.id)?.content ?? '';
	};

	afterEach(() => setEpisodesDir(CONV_ID, null));

	it('replaces the old hint, with the real folder where the manifest says {dir}', () => {
		setEpisodesDir(CONV_ID, DIR);

		const content = framed({ ...makeCompactionNode('c1', 'summary'), manifest: MANIFEST });

		expect(content).toContain(`read_file: ${DIR}/node-NN.md`);
		expect(content).toContain('Setting up the orders database');
		expect(content).not.toContain('{dir}');
		expect(content).not.toContain(COMPACTION.EPISODES_HINT.slice(0, 60));
	});

	it('keeps the old hint on a compaction saved before the manifest existed', () => {
		setEpisodesDir(CONV_ID, DIR);

		expect(framed(makeCompactionNode('c1', 'summary'))).toContain(COMPACTION.EPISODES_HINT.replace('{dir}', DIR));
	});

	it('shows no manifest and no wrong path when the folder is not known', () => {
		const content = framed({ ...makeCompactionNode('c1', 'summary'), manifest: MANIFEST });

		expect(content).not.toContain('Earlier parts of this chat');
		expect(content).not.toContain('{dir}');
	});

	it('follows a folder that moved: the path is put in at every request, never kept on the node', () => {
		const node = { ...makeCompactionNode('c1', 'summary'), manifest: MANIFEST };

		setEpisodesDir(CONV_ID, DIR);
		expect(framed(node)).toContain(`${DIR}/node-NN.md`);
		setEpisodesDir(CONV_ID, '/Users/x/.margin/workspaces/w/chats/conv/episodes');
		expect(framed(node)).toContain('/workspaces/w/chats/conv/episodes/node-NN.md');
		expect(node.manifest).toContain('{dir}');
	});

	it('keeps the whole frame (ledger and manifest) inside the frame budget, dropping the oldest ledger lines first', () => {
		setEpisodesDir(CONV_ID, DIR);

		const manifest = `${MANIFEST}\n${'  n2   a very long line '.repeat(120)}`;
		const ledger = Array.from({ length: 300 }, (_, i) => `${i + 1}. exec_shell_command make step${i} -> ok: make step${i}; exit 0`).join('\n');
		const template = COMPACTION.CONTEXT_TEMPLATE.replace(COMPACTION.SUMMARY_PLACEHOLDER, () => 's').length;
		const content = framed({ ...makeCompactionNode('c1', 's'), ledger, manifest });

		// a few characters of headings fall outside the count, the same as the ledger test above
		expect((content.length - template - 40) / COMPACTION.CHARS_PER_TOKEN).toBeLessThanOrEqual(COMPACTION.MEMORY_FRAME_MAX_TOKENS);
		expect(content).toContain('300. exec_shell_command');
		expect(content).not.toContain('\n1. exec_shell_command');
	});

	it('is not added twice when the list was already cut and framed', () => {
		setEpisodesDir(CONV_ID, DIR);

		const node = { ...makeCompactionNode('c1', 's'), manifest: MANIFEST };
		const once = sliceAtLastCompaction([node, makeMessage('u2', MessageRole.USER, 'q')]);

		expect(sliceAtLastCompaction(once)[0].content).toBe(once[0].content);
	});
});
