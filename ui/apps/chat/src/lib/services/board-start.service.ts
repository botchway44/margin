/**
 * `/board [template]` (docs/plans/chat-whiteboard.md, section 4): opens this chat's Board tab, and with a template name starts the board from it: the template's starter
 * layout is drawn when the board is empty (a board with a drawing on it is never replaced), and its prompt joins the chat's system message. Never throws: a problem is a toast.
 */
import { readBoard, writeBoard } from './board.service';
import { addTemplateNote, readBoardTemplate } from './board-template.service';
import { describeError } from './store-error';
import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
import { sidePanel } from '#lib/stores/side-panel.svelte.ts';
import type { ChatUploadedFile } from '#lib/types/index.ts';
import { cleanElements, layoutFile } from '#lib/utils/board/board-clean.ts';
import { parseBoardCommand } from '#lib/utils/board/board-command.ts';
import { parseBoard } from '#lib/utils/board/board-file.ts';
import { liveBoard, markBoard } from '#lib/utils/board/board-live.ts';
import { runExclusive } from '#lib/utils/board/board-queue.ts';
import { isObject, type Json, type JsonObject } from '#lib/utils/board/json.ts';
import { toast } from 'svelte-sonner';

const NOT_EMPTY =
	'The board already has a drawing, so the template was not drawn on it. Its instructions are set for this chat.';
const liveCount = (text: string): number => {
	const board = parseBoard(text);

	return board.ok ? board.elements.filter((e) => e.isDeleted !== true).length : 0;
};

/** Draws the starter layout on the chat's board when it is empty; says so when it is not. What a board never draws (an iframe, an embed, links) is left out of it first. */
export async function drawLayout(chat: string, layout: Json): Promise<void> {
	const list = isObject(layout) ? layout.elements : undefined;

	if (!Array.isArray(list) || !isObject(layout)) return;

	const elements = cleanElements(list.filter((e): e is JsonObject => isObject(e)));

	await runExclusive(chat, async () => {
		const open = liveBoard(chat);

		if (open) {
			if (liveCount(open.elementsText()) > 0) toast.info(NOT_EMPTY);
			else open.replaceElements(JSON.stringify(elements));

			return;
		}

		const saved = (await readBoard(chat)).text;

		if (saved !== null && liveCount(saved) > 0) {
			toast.info(NOT_EMPTY);

			return;
		}

		await writeBoard(chat, JSON.stringify(layoutFile(layout, elements)));
		markBoard(chat);
	});
}

/** `argument` is what was typed after `/board`: nothing for the empty board, or a template's name. On the new-chat page the chat is made first (a board lives in a chat's
 * folder), and `draft`, the words still in the message box, goes with it. */
export async function startBoard(
	argument: string,
	draft?: { message: string; files: ChatUploadedFile[] }
): Promise<void> {
	const command = parseBoardCommand(`/board ${argument}`.trim());

	if (!command) {
		toast.warning(
			'A template name has lower-case letters, digits and hyphens only, like flowchart.'
		);

		return;
	}

	try {
		const chat =
			sidePanel.boardChat ??
			conversationsStore.activeConversation?.id ??
			(await conversationsStore.createConversation(undefined, draft));

		if (command.template !== null) {
			const template = await readBoardTemplate(command.template);

			if (template.layout !== null) await drawLayout(chat, template.layout);

			await addTemplateNote(template);
		}

		sidePanel.openBoard();
	} catch (error) {
		toast.warning(describeError(error));
	}
}
