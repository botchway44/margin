/**
 * The notes at the start of the system message, as labelled parts. ONE function decides what goes in and in which order:
 * the real request (`withLearningNotes` in chat.service.ts) joins these parts, and the Context tab counts the very same
 * parts, so the tab can never show a prompt the model does not get. The joined text is byte-identical to what the request
 * always had (the model server's prompt cache depends on that).
 */

export type NotePartKey = 'principles' | 'explain' | 'memory' | 'folder' | 'sources' | 'pinned' | 'jobs';

export interface NotePart {
	key: NotePartKey;
	text: string;
}

export interface NoteInputs {
	/** What the model is told about interactive drawings (explain/instructions.ts); left out when not given, and, like the default principles, when the person wrote their own system message. */
	explain?: string;
	/** The default principles text ('' when not loaded). */
	fallback: string;
	/** The opened folder's description. */
	folder: string;
	/** The connected-sources line. */
	google: string;
	/** The line naming the connectors a scheduled job may use. */
	jobConnectors: string;
	/** The notes from me/ and this chat's folder. */
	learning: string;
	/** True when the person wrote their own system message: the default principles then stay out. */
	ownSystem: boolean;
	/** The facts pinned in this chat. */
	pinned: string;
}

/** The non-empty parts, in the order they go into the request. */
export function promptNoteParts(inputs: NoteInputs): NotePart[] {
	const all: NotePart[] = [
		{ key: 'principles', text: inputs.ownSystem ? '' : inputs.fallback },
		{ key: 'explain', text: inputs.ownSystem ? '' : (inputs.explain ?? '') },
		{ key: 'memory', text: inputs.learning },
		{ key: 'folder', text: inputs.folder },
		{ key: 'sources', text: inputs.google },
		{ key: 'pinned', text: inputs.pinned },
		{ key: 'jobs', text: inputs.jobConnectors }
	];

	return all.filter((part) => Boolean(part.text));
}

export function joinNoteParts(parts: NotePart[]): string {
	return parts.map((part) => part.text).join('\n\n');
}
