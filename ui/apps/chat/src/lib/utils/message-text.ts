import type { DatabaseMessage } from '#lib/types/index.ts';

/** The text of a stored message as the request carries it: its words, its tool calls, the text of its attachments. */
export function messageText(message: DatabaseMessage): { images: number; text: string } {
	let text = `${message.content ?? ''}${message.role === 'user' && message.pinDelta ? `\n\n${message.pinDelta}` : ''}${message.toolCalls ? `\n${message.toolCalls}` : ''}`;
	let images = 0;

	for (const extra of message.extra ?? []) {
		if ('content' in extra && typeof extra.content === 'string') text += `\n${extra.content}`;
		else if ('quote' in extra || 'comment' in extra) text += `\n${'quote' in extra ? (extra.quote ?? '') : ''}\n${'comment' in extra ? (extra.comment ?? '') : ''}`;

		if ('base64Url' in extra && !('content' in extra)) images += 1;
	}

	return { images, text };
}
