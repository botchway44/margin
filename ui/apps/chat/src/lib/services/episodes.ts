/**
 * Saves the original text of what a compaction summarized as files (periodic memory), through the
 * chat store. See store/src/chatstore/episodes.py. Best effort: the compaction itself never fails
 * because the files could not be written.
 */
import { STORE_URL } from './remote-db';

export interface EpisodeMessage {
	role: string;
	content: string;
	/** The calls an assistant message made, and the call a tool result answers: the store needs them to know whose output is private. */
	toolCalls?: string;
	toolCallId?: string;
	/** The message's id and time: the ledger points at the tool message that holds a result. */
	id?: string;
	timestamp?: number;
}

/** What the store gets of one message: its words, and the tool call ids that tell it which tool a result came from. */
export function toEpisodeMessage(
	m: { role: string; toolCalls?: string; toolCallId?: string; id?: string; timestamp?: number },
	content: string
): EpisodeMessage {
	return {
		content,
		role: m.role,
		...(m.id ? { id: m.id } : {}),
		...(m.timestamp ? { timestamp: m.timestamp } : {}),
		...(m.toolCalls ? { toolCalls: m.toolCalls } : {}),
		...(m.toolCallId ? { toolCallId: m.toolCallId } : {})
	};
}

/**
 * Saves the episode. Resolves with the tail of the actions ledger the store built from the tool calls
 * (its text, newest line last), or '' when there is none or the save failed.
 */
export async function saveEpisode(
	convId: string,
	title: string,
	index: number,
	messages: EpisodeMessage[],
	summary: string
): Promise<string> {
	try {
		const response = await fetch(`${STORE_URL}/api/episodes`, {
			body: JSON.stringify({ convId, index, messages, summary, title }),
			headers: { 'content-type': 'application/json' },
			method: 'POST'
		});

		if (!response.ok) {
			console.warn('Episode not saved:', response.status);

			return '';
		}

		const reply: { ledger?: unknown } = await response.json();

		return typeof reply.ledger === 'string' ? reply.ledger : '';
	} catch (error) {
		console.warn('Episode not saved:', error);

		return '';
	}
}
