/**
 * Changing a chat's project, or the folders its chat may use, while the model is replying would cut the reply off from its files. Every such action asks
 * this first and shows the words it returns: ONE rule for move, leave, delete a project and remove a folder.
 */
export function replyingWords(loading: readonly string[], chatIds: readonly string[], who: 'chat' | 'project', action: string): string | null {
	if (!chatIds.some((id) => loading.includes(id))) return null;

	return `${who === 'chat' ? 'This chat is' : 'A chat in this project is'} replying. ${action} when the reply is finished.`;
}
