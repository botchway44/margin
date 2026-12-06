/**
 * Saves the original text of what a compaction summarized as files (periodic memory), through the
 * chat store. See store/src/chatstore/episodes.py. Best effort: the compaction itself never fails
 * because the files could not be written.
 */
import { STORE_URL } from './remote-db';

export interface EpisodeMessage {
	role: string;
	content: string;
}

export async function saveEpisode(
	convId: string,
	title: string,
	index: number,
	messages: EpisodeMessage[],
	summary: string
): Promise<void> {
	try {
		const response = await fetch(`${STORE_URL}/api/episodes`, {
			body: JSON.stringify({ convId, index, messages, summary, title }),
			headers: { 'content-type': 'application/json' },
			method: 'POST'
		});

		if (!response.ok) console.warn('Episode not saved:', response.status);
	} catch (error) {
		console.warn('Episode not saved:', error);
	}
}
