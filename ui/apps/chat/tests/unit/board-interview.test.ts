import { withTemplateNote } from '#lib/utils/board/board-command.ts';
import { getChatCommands } from '#lib/utils/chat-commands.ts';
import { describe, expect, it } from 'vitest';

describe('/interview', () => {
	const options = {
		canCompact: () => true,
		canEditSystemMessage: () => true,
		canOpenBoard: () => true,
		hasCwdTools: () => true,
		hasPrompts: () => true,
		showModelSelector: true
	};

	it('is a command that takes a template name, always available, and /board takes one too', () => {
		const commands = getChatCommands(options);

		expect(commands.find((c) => c.name === 'interview')).toMatchObject({
			action: 'interview',
			disabled: false,
			takesArgument: true
		});
		expect(commands.find((c) => c.name === 'board')).toMatchObject({
			action: 'board',
			disabled: false,
			takesArgument: true
		});
	});

	it('lists the template names in the descriptions of /board and /interview when it knows them', () => {
		const plain = getChatCommands(options).find((c) => c.name === 'board');
		const named = getChatCommands({ ...options, boardTemplates: () => ['flowchart', 'mine'] });

		expect(plain?.description).not.toContain('Templates:');
		expect(named.find((c) => c.name === 'board')?.description).toContain('Templates: flowchart, mine.');
		expect(named.find((c) => c.name === 'interview')?.description).toContain('Templates: flowchart, mine.');
	});

	it('adds the template note after the system message, once', () => {
		expect(withTemplateNote('', 'NOTE')).toBe('NOTE');
		expect(withTemplateNote('  Be brief.  ', 'NOTE')).toBe('Be brief.\n\nNOTE');
		expect(withTemplateNote('Be brief.\n\nNOTE', 'NOTE')).toBe('Be brief.\n\nNOTE');
	});
});
