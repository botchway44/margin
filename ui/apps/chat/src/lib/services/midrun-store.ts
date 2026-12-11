/** The chat store as the place a chat's `midRun` record lives (services/midrun-persist.ts). */
import { MessageRole } from '#lib/enums/index.ts';
import { filterByLeafNodeId } from '#lib/utils/branching.ts';
import { DatabaseService } from './database.service';
import { MidRunPersistence } from './midrun-persist';

export function chatStoreMidRun(): MidRunPersistence {
	return new MidRunPersistence({
		branch: async (convId, currNode) => {
			const messages = await DatabaseService.getConversationMessages(convId);

			const path = filterByLeafNodeId(messages, currNode, true);
			const settled = path.filter((m) => m.role !== MessageRole.ASSISTANT || m.content.trim() !== '' || m.toolCalls);

			return { ids: new Set(path.map((m) => m.id)), last: settled.at(-1)?.id ?? null };
		},
		read: async (convId) => {
			const conv = await DatabaseService.getConversation(convId);

			return conv ? { currNode: conv.currNode, midRun: conv.midRun } : undefined;
		},
		write: (convId, value) => DatabaseService.updateConversation(convId, { midRun: value })
	});
}
