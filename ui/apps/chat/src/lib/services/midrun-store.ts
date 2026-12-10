/** The chat store as the place a chat's `midRun` record lives (services/midrun-persist.ts). */
import { filterByLeafNodeId } from '#lib/utils/branching.ts';
import { DatabaseService } from './database.service';
import { MidRunPersistence } from './midrun-persist';

export function chatStoreMidRun(): MidRunPersistence {
	return new MidRunPersistence({
		branch: async (convId, currNode) => {
			const messages = await DatabaseService.getConversationMessages(convId);

			return new Set(filterByLeafNodeId(messages, currNode, true).map((m) => m.id));
		},
		read: async (convId) => {
			const conv = await DatabaseService.getConversation(convId);

			return conv ? { currNode: conv.currNode, midRun: conv.midRun } : undefined;
		},
		write: (convId, value) => DatabaseService.updateConversation(convId, { midRun: value })
	});
}
