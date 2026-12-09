/** What a delete confirmation adds when the chats being deleted made scheduled jobs: the jobs are kept. Nothing when there are none. */
export function jobsKeptText(count: number, chats: number): string {
	if (count <= 0) return '';

	const jobs = count === 1 ? '1 scheduled job' : `${count} scheduled jobs`;

	return ` ${jobs} made in ${chats === 1 ? 'this chat' : 'these chats'} will be kept and keep running; ${count === 1 ? 'it' : 'they'} will show "chat deleted".`;
}
