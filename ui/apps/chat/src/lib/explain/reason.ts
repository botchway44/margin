// The one plain sentence a card shows when a drawing failed. The technical error text stays in the "View the code" view.

export function plainReason(error: string): string {
	const e = error.toLowerCase();

	if (e.includes('never finished') || e.includes('never ends')) return 'The page took too long.';

	if (e.includes('too big')) return 'The page is too big to show.';

	if (e.includes('drew nothing') || e.includes('empty') || e.includes('none appears')) return 'The page did not draw anything.';

	if (e.includes('stopped responding')) return 'The page stopped responding.';

	if (e.includes('error') || e.includes('blocked')) return 'The page had an error and stopped.';

	return 'The page could not be drawn.';
}
