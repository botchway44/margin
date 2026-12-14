/**
 * The caps on what one message can carry as selected things (docs/plans/select-and-ask.md 3.4). One place, so the list, the block the model reads and the
 * cards all agree. Over a cap the person is told in plain words (`ASK_REFUSAL_TEXT`); nothing is dropped silently.
 */
export const ASK_LIMITS = {
	/** a comment on one card */
	MAX_COMMENT: 1000,
	/** a heading kept with a place */
	MAX_HEADING: 120,
	/** selected things in one message */
	MAX_ITEMS: 20,
	/** pictures in one message (about 1,300 tokens each) */
	MAX_PICTURES: 6,
	/** one quote (the same as a pinned web selection) */
	MAX_QUOTE: 4000,
	/** a title or an address in the block */
	MAX_TITLE: 200,
	/** the words of all quotes together */
	MAX_TOTAL: 24000
} as const;

export const ASK_REFUSAL_TEXT = {
	characters: 'That is all the words one message can carry (24,000). Send these first.',
	items: `That is the most for one message (${ASK_LIMITS.MAX_ITEMS}). Send these first.`,
	pictures: `That is the most pictures for one message (${ASK_LIMITS.MAX_PICTURES}). Send these first.`
} as const;

/** What a person is told when a selection cannot be asked about. */
export const ASK_SELECTION_REFUSAL = {
	empty: 'Select some words first.',
	outside: 'Select inside one file or page.',
	'two-parts': 'Select inside one file or page.'
} as const;
