const WORDS_SHOWN = 8;

/**
 * What Settings says under the System Message field about the built-in default principles: the
 * truth about what is sent while the field is empty, and whether there is a custom text to reset.
 */
export function principlesLine(
	custom: string,
	defaultText: string
): { canReset: boolean; text: string } {
	if (!defaultText) return { canReset: false, text: '' };

	const words = defaultText.split(/\s+/);
	const start = words.slice(0, WORDS_SHOWN).join(' ') + (words.length > WORDS_SHOWN ? '...' : '');

	return {
		canReset: custom.trim() !== '',
		text: `Default: ${start} (used until you write your own)`
	};
}
