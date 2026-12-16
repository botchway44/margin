/**
 * `/interview [template]` (docs/plans/chat-whiteboard.md, section 4): read a whiteboard template from the store (`GET /api/board/templates/<name>`) and add its
 * prompt to this chat's system message, where it stays with the chat. It needs no Board tab. Never throws: a template that is gone says so in a toast.
 */
import { STORE_URL } from './remote-db';
import { describeError, storeFailure, storeFetch } from './store-error';
import { SYSTEM_MESSAGE_PLACEHOLDER } from '#lib/constants/index.ts';
import { chatStore, conversationsStore } from '#lib/stores/index.ts';
import {
	parseBoardCommand,
	templateNote,
	withTemplateNote
} from '#lib/utils/board/board-command.ts';
import { isObject, type Json, str } from '#lib/utils/board/json.ts';
import { toast } from 'svelte-sonner';

export interface BoardTemplate {
	/** the starter board (an Excalidraw file), or null for a blank start */
	layout: Json | null;
	prompt: string;
	title: string;
}

/** One template from the store. Throws a StoreError (or a plain Error for an answer that is not a template). */
export async function readBoardTemplate(name: string): Promise<BoardTemplate> {
	const response = await storeFetch(`${STORE_URL}/api/board/templates/${encodeURIComponent(name)}`);

	if (!response.ok) throw await storeFailure(response);

	const body: Json = await response.json();
	const prompt = isObject(body) ? str(body.prompt) : '';

	if (!isObject(body) || prompt === '') throw new Error('That template could not be read.');

	return { layout: isObject(body.layout) ? body.layout : null, prompt, title: str(body.title, name) };
}

/** `argument` is what was typed after `/interview`: nothing for the generic interview, or a template's name. */
export async function startInterview(argument: string): Promise<void> {
	const command = parseBoardCommand(`/interview ${argument}`.trim());

	if (!command?.template) {
		toast.warning(
			'A template name has lower-case letters, digits and hyphens only, like system-design.'
		);

		return;
	}

	try {
		await addTemplateNote(await readBoardTemplate(command.template));
	} catch (error) {
		toast.warning(describeError(error));
	}
}

/** The template's prompt joins this chat's system message (once), where it stays with the chat. */
export async function addTemplateNote(template: BoardTemplate): Promise<void> {
	const active = conversationsStore.activeConversation;
	const existing = active
		? conversationsStore.systemMessage?.content
		: chatStore.pendingSystemMessage;
	const current = existing && existing !== SYSTEM_MESSAGE_PLACEHOLDER ? existing : '';

	await chatStore.saveSystemPrompt(withTemplateNote(current, templateNote(template)));
	toast.info(`${template.title} is set for this chat.`);
}
