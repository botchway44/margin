/**
 * How many messages each chat holds, for many chats in ONE store call (`POST /api/messages/count-messages`, C-107).
 * The export picker used to read every message of every chat just to show this number. The store refuses more than 500 ids a call.
 */
import { STORE_URL } from './remote-db';
import { storeFailure } from './store-error';
import { sendAs } from './store-read';

const MAX_IDS = 500;

export async function getMessageCounts(ids: string[]): Promise<Map<string, number>> {
	const counts = new Map<string, number>();

	for (let from = 0; from < ids.length; from += MAX_IDS) {
		const response = await sendAs('full', `${STORE_URL}/api/messages/count-messages`, {
			body: JSON.stringify({ ids: ids.slice(from, from + MAX_IDS) }),
			headers: { 'content-type': 'application/json' },
			method: 'POST'
		});

		if (!response.ok) throw await storeFailure(response);

		const reply = (await response.json()) as { counts: Record<string, number> };

		for (const [id, count] of Object.entries(reply.counts)) counts.set(id, count);
	}

	return counts;
}
