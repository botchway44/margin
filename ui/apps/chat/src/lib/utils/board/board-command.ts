/**
 * The two ways to start a board from the composer: `/board [template]` and `/interview [template]` (docs/plans/chat-whiteboard.md, section 4). Pure: this only reads
 * the line. Opening the Board tab and loading the template are done by the code that handles the command.
 *
 *   /board                  an empty board
 *   /board flowchart        the board, started from the template called flowchart
 *   /interview              the built-in generic interview template: only its instructions join the chat (no board is opened or drawn)
 *   /interview system-design   the same for that template: its instructions join the chat's system message; use /board <name> to open the board and draw its starter layout
 */
export type BoardCommand = { command: 'board' | 'interview'; template: string | null };

/** A template's name: lower-case letters, digits and hyphens, starting with a letter or digit (the store checks the same rule). */
export const TEMPLATE_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

export const GENERIC_INTERVIEW = 'interview';

/** The command in a composer line, or null when the line is not one. A name that cannot be a template's name is `null` too, so it is never sent to the store. */
export function parseBoardCommand(line: string): BoardCommand | null {
	const match = /^\/(board|interview)(?:\s+(\S+))?\s*$/i.exec(line.trim());

	if (!match) return null;

	const command = match[1].toLowerCase() === 'board' ? 'board' : 'interview';
	const name = match[2]?.toLowerCase();

	if (name !== undefined && !TEMPLATE_NAME.test(name)) return null;

	return { command, template: name ?? (command === 'interview' ? GENERIC_INTERVIEW : null) };
}

/** The note a template adds to the chat: its title, then its prompt. It belongs to that chat from then on. */
export function templateNote(template: { prompt: string; title: string }): string {
	return `Whiteboard template: ${template.title}\n\n${template.prompt}`;
}

/** The system message with the template's note added after what is there; the same note is never added twice. */
export function withTemplateNote(current: string, note: string): string {
	if (current.includes(note)) return current;

	return current.trim() === '' ? note : `${current.trim()}\n\n${note}`;
}
