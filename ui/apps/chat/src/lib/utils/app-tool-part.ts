/** The app's own tools (run by the app, not the model server), named by the part of the app they belong to (the tool settings list them under it). */

/** Google tools that change something outside Margin: when the store has not listed one, it is assumed to be a change (the safe class), never a read. */
export const CHANGE_TOOL_NAMES: readonly string[] = ['sheets_update'];

export const APP_TOOL_PARTS: [RegExp, string][] = [
	[/^task_/, 'Tasks'],
	[/^schedule_/, 'Scheduled jobs'],
	[/^notebook_/, 'Notebook'],
	[/^output_/, 'Long results'],
	// every Google tool: Gmail, Calendar, Drive, the three Sheets readers and the one that changes cells, Contacts, Tasks
	[/^(google_|gmail_|calendar_|drive_|sheets_|contacts_|tasks_)/, 'Google'],
	[/^sandbox/, 'Sandbox machine'],
	[/^web_/, 'Web search and pages'],
	[/^browser_/, 'Web browser'],
	[/^computer_/, 'Computer control']
];

export function appToolPart(name: string): string {
	return APP_TOOL_PARTS.find(([pattern]) => pattern.test(name))?.[1] ?? 'Other app tools';
}
