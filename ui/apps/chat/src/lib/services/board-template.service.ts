/**
 * `/interview [template]` (docs/plans/chat-whiteboard.md, section 4): read a whiteboard template from the store (`GET /api/board/templates/<name>`) and add its
 * prompt to this chat's system message, where it stays with the chat. It needs no Board tab. Never throws: a template that is gone says so in a toast.
 */
import { DatabaseService } from './database.service';
import { STORE_URL } from './remote-db';
import { describeError, storeFailure, storeFetch } from './store-error';
import { SYSTEM_MESSAGE_PLACEHOLDER } from '#lib/constants/index.ts';
import { chatStore, conversationsStore } from '#lib/stores/index.ts';
import {
	parseBoardCommand,
	TEMPLATE_NAME,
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

/** The names of the templates the store offers (shipped and the person's own), in its order. Throws like readBoardTemplate. */
export async function listBoardTemplates(): Promise<string[]> {
	const response = await storeFetch(`${STORE_URL}/api/board/templates`);

	if (!response.ok) throw await storeFailure(response);

	const body: Json = await response.json();
	const list = isObject(body) ? body.templates : undefined;

	return Array.isArray(list)
		? list.filter(isObject).map((t) => str(t.name)).filter((name) => TEMPLATE_NAME.test(name))
		: [];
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

/** Writes the chat's system message without opening its editor (chatStore.saveSystemPrompt belongs to the editor: the message grabs the edit for itself). Before the chat exists the text waits for it. */
async function setSystemText(content: string): Promise<void> {
	if (!conversationsStore.activeConversation) {
		chatStore.pendingSystemMessage = content;

		return;
	}

	const id = await chatStore.addSystemPrompt(undefined, { edit: false });

	if (!id) throw new Error('The system message could not be written.');

	await DatabaseService.updateMessage(id, { content });

	const index = conversationsStore.findMessageIndex(id);

	if (index !== -1) conversationsStore.updateMessageAtIndex(index, { content });
}

/** The template's prompt joins this chat's system message (once), where it stays with the chat. */
export async function addTemplateNote(template: BoardTemplate): Promise<void> {
	const active = conversationsStore.activeConversation;
	const existing = active
		? conversationsStore.systemMessage?.content
		: chatStore.pendingSystemMessage;
	const current = existing && existing !== SYSTEM_MESSAGE_PLACEHOLDER ? existing : '';

	await setSystemText(withTemplateNote(current, templateNote(template)));
	toast.info(`${template.title} is set for this chat.`);
}
