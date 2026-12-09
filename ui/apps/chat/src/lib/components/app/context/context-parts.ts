/** How each row of the Context tab is named and coloured. The colour is never the only cue: every row also carries its name. */
import type { RowKey } from '#lib/utils/context-breakdown.ts';

interface RowStyle {
	/** One short line under the name, or '' for none. Kept to a few words (nothing is crammed in a row). */
	line: string;
	label: string;
	/** The swatch: a Margin colour token. */
	swatch: string;
}

export const ROW_STYLE: Record<RowKey, RowStyle> = {
	accounts: { label: 'Connected accounts', line: 'Which accounts the model may use', swatch: 'bg-fill-info/50' },
	answer: { label: 'Room for the answer', line: 'Kept free for what the model writes', swatch: 'border border-muted-foreground/60 bg-transparent' },
	folder: { label: 'Folder description', line: 'Map and project notes of the opened folder', swatch: 'bg-fill-info' },
	formatting: { label: 'Formatting', line: 'The chat template around your messages', swatch: 'bg-muted-foreground/40' },
	free: { label: 'Free space', line: '', swatch: 'bg-muted' },
	memory: { label: 'Memory', line: '', swatch: 'bg-primary' },
	messages: { label: 'Messages', line: 'Yours, the answers and tool results', swatch: 'bg-foreground/70' },
	pinned: { label: 'Pinned facts', line: 'Facts you pinned in this chat', swatch: 'bg-primary/50' },
	summary: { label: 'Summary of earlier', line: 'Replaces the old messages after a compaction', swatch: 'bg-foreground/40' },
	system: { label: 'System prompt', line: 'Your instructions to the model', swatch: 'bg-foreground' },
	tools: { label: 'Tools', line: 'Sent with every message', swatch: 'bg-muted-foreground' }
};
