/** Puts a marked-up picture and its words in the message box (the rule is in send-plan.ts). */
import { annotateStore } from '#lib/stores/annotate.svelte.ts';
import { conversationsStore } from '#lib/stores/conversations/index.svelte.ts';
import { planSend } from '#lib/utils/annotate/send-plan.ts';

/** One picture as the file the message box holds. */
export function pictureToUpload(png: Blob, name: string): Promise<ChatUploadedFile> {
	return new Promise((resolve, reject) => {
		const file = new File([png], name, { type: 'image/png' });
		const reader = new FileReader();

		reader.onerror = () => reject(new Error('Could not read the marked-up picture.'));
		reader.onload = () =>
			resolve({
				file,
				id: `markup-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
				name,
				preview: String(reader.result),
				size: file.size,
				type: file.type
			});
		reader.readAsDataURL(file);
	});
}

/** Puts the result where the plan says. Returns the chat it landed in. */
export async function deliver(
	chatId: string | undefined,
	message: string,
	files: ChatUploadedFile[]
): Promise<string> {
	const plan = planSend(chatId);

	if (plan.target === 'chat') {
		// the chat's own message box takes it (ChatScreenForm); if that chat's box is not on screen yet it waits there
		annotateStore.deliverToChat(plan.chatId, message, files);

		return plan.chatId;
	}

	return conversationsStore.createConversation(undefined, { files, message });
}
