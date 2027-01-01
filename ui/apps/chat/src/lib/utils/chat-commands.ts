import { CWD_COMMAND_NAME, SET_WORKING_DIRECTORY_LABEL } from '#lib/constants/index.ts';
import { ChatFormCommandAction } from '#lib/enums/index.ts';
import type { ChatCommandsOptions, ChatFormCommand } from '#lib/types/index.ts';

/** the most template names a picker line lists (the rest are "+N more": a line is never crammed) */
const NAMES_SHOWN = 8;

/**
 * The slash commands surfaced by the `/` command picker, in display order.
 *
 * Availability is supplied as predicates rather than store imports: this
 * module is re-exported through the `#lib/utils/index.ts` barrel, and importing
 * stores at module load would create a circular dependency (the stores
 * themselves import from `#lib/utils/index.ts`).
 */
export function getChatCommands(options: ChatCommandsOptions): ChatFormCommand[] {
	const templates = options.boardTemplates?.() ?? [];
	const shown = templates.slice(0, NAMES_SHOWN).join(', ');
	const more = templates.length > NAMES_SHOWN ? ` +${templates.length - NAMES_SHOWN} more` : '';
	const named = templates.length > 0 ? ` Templates: ${shown}${more}.` : '';

	return [
		{
			action: ChatFormCommandAction.PROMPT,
			description: 'Insert an MCP prompt',
			disabled: !options.hasPrompts(),
			name: 'prompt',
			takesArgument: true
		},
		{
			action: ChatFormCommandAction.CWD,
			description: SET_WORKING_DIRECTORY_LABEL,
			disabled: !options.hasCwdTools(),
			keywords: ['current working directory'],
			name: CWD_COMMAND_NAME,
			takesArgument: true
		},
		{
			action: ChatFormCommandAction.BOARD,
			description: `Open this chat's whiteboard (add a template name, like flowchart).${named}`,
			disabled: !options.canOpenBoard(),
			keywords: ['draw', 'diagram', 'whiteboard', 'excalidraw'],
			name: 'board',
			takesArgument: true
		},
		{
			action: ChatFormCommandAction.INTERVIEW,
			description: `Start a whiteboard interview (add a template name, like system-design).${named}`,
			disabled: false,
			keywords: ['practice', 'design'],
			name: 'interview',
			takesArgument: true
		},
		{
			action: ChatFormCommandAction.MODEL,
			description: 'Select model',
			disabled: !options.showModelSelector,
			name: 'model'
		},
		{
			action: ChatFormCommandAction.COMPACT,
			description: 'Summarize to free up context',
			disabled: !options.canCompact(),
			keywords: ['summarize', 'context'],
			name: 'compact'
		},
		{
			action: ChatFormCommandAction.MOVE,
			description: 'Move to another folder and bring this chat\'s files (add "all" for every file)',
			disabled: false,
			keywords: ['folder', 'directory', 'transfer'],
			name: 'move',
			takesArgument: true
		},
		{
			action: ChatFormCommandAction.COPY,
			description: "Copy this chat's files to another folder and work there",
			disabled: false,
			keywords: ['folder', 'directory', 'transfer'],
			name: 'copy',
			takesArgument: true
		},
		{
			action: ChatFormCommandAction.PIN,
			description: 'Keep a fact word for word, even after compaction',
			disabled: false,
			keywords: ['remember', 'fact', 'keep'],
			name: 'pin',
			takesArgument: true
		},
		{
			action: ChatFormCommandAction.PINS,
			description: 'Show the pinned facts',
			disabled: false,
			keywords: ['remembered', 'facts'],
			name: 'pins'
		},
		{
			action: ChatFormCommandAction.AUTOPINS,
			description: 'Turn pinning as we go on or off for this chat',
			disabled: false,
			keywords: ['automatic', 'pins', 'remember'],
			name: 'autopins',
			takesArgument: true
		},
		{
			action: ChatFormCommandAction.UNPIN,
			description: 'Remove a pinned fact (its number, or all)',
			disabled: false,
			name: 'unpin',
			takesArgument: true
		},
		{
			action: ChatFormCommandAction.SYSTEM_MESSAGE,
			description: 'Edit the system message',
			disabled: !options.canEditSystemMessage(),
			keywords: ['system prompt', 'instructions'],
			name: 'system-message'
		}
	];
}

/** The commands the list shows for the words typed after `/`. A greyed-out command typed by its whole name is shown alone, so Enter never runs a different one. */
export function matchCommands(commands: ChatFormCommand[], query: string): ChatFormCommand[] {
	const words = query.trim().toLowerCase();

	if (!words) return commands;

	const named = commands.find((c) => c.name.toLowerCase() === words);

	if (named?.disabled) return [named];

	return commands.filter(
		(c) =>
			c.name.toLowerCase().includes(words) ||
			c.description.toLowerCase().includes(words) ||
			(c.keywords ?? []).some((k) => k.toLowerCase().includes(words))
	);
}
